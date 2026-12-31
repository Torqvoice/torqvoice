'use server'

import { cookies } from 'next/headers'
import { getLocale } from 'next-intl/server'
import { saveInitialWorkshopLocale } from '@/features/settings/Lib/initialWorkshopLocale'
import { db } from '@/lib/db'
import { withAuth } from '@/lib/with-auth'
import {
  createOrganizationSchema,
  inviteMemberSchema,
  updateMemberRoleSchema,
} from '../Schema/teamSchema'
import { revalidatePath } from 'next/cache'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { setTechnicianStanding } from '../Lib/technicianStanding'
import { revokeTechnicianCredentials } from '../Lib/revokeTechnicianCredentials'
import { sameEmail } from '@/lib/email-address'
import { emailVerificationRequired } from '@/lib/email-verification-policy'
import {
  isCloudMode,
  organizationAllowance,
  FeatureGatedError,
  SINGLE_WORKSHOP_MESSAGE,
} from '@/lib/features'
import { demoGuard } from '@/lib/demo'
import { canInvite } from '../Lib/invitationRules'
import { createAndSendInvitation, sendAddedToTeamMail } from '../Lib/createInvitation'
import { customRoleName } from '../Lib/customRoleName'
import { memberSeats } from '../Lib/memberSeats'

export async function getOrganization() {
  return withAuth(
    async ({ userId, organizationId, role, isAdmin }) => {
      // Find org where user is a member
      const membership = await db.organizationMember.findFirst({
        where: { userId, organizationId },
        include: {
          organization: {
            include: {
              members: {
                orderBy: { role: 'asc' },
                include: {
                  customRole: { select: { id: true, name: true } },
                },
              },
            },
          },
        },
      })

      if (!membership) return null

      // Look up user details for each member
      const memberUserIds = membership.organization.members.map((m) => m.userId)
      const users = await db.user.findMany({
        where: { id: { in: memberUserIds } },
        select: { id: true, name: true, email: true, phone: true },
      })
      const userMap = new Map(users.map((u) => [u.id, u]))

      const membersWithUsers = membership.organization.members.map((m) => ({
        id: m.id,
        role: m.role,
        roleId: m.roleId,
        customRoleName: m.customRole?.name || null,
        user: userMap.get(m.userId) || { id: m.userId, name: 'Unknown', email: '', phone: null },
      }))

      return {
        organization: {
          id: membership.organization.id,
          name: membership.organization.name,
          members: membersWithUsers,
        },
        // Who is asking, as the actions behind this page will see them.
        viewer: { userId, role, isAdmin },
      }
    },
    {
      requiredPermissions: [{ action: PermissionAction.READ, subject: PermissionSubject.SETTINGS }],
    }
  )
}

export async function createOrganization(input: unknown) {
  return withAuth(
    async ({ userId }) => {
      // A visitor-created org survives the per-org demo reset and hijacks the
      // shared demo user's active-org cookie for every later visitor.
      demoGuard()
      const data = createOrganizationSchema.parse(input)

      const allowance = await organizationAllowance(userId)
      if (!allowance.allowed) {
        // On the cloud this is a plan limit and the client offers the way to
        // a plan; on a self-hosted install it is the licence, and the message
        // says where that lives.
        if (!isCloudMode()) throw new Error(SINGLE_WORKSHOP_MESSAGE)
        throw new FeatureGatedError(
          'maxOrganizations',
          `You have reached the maximum number of organizations (${allowance.max}) for your plan. Upgrade to create more.`,
          allowance.max
        )
      }

      // Invoices and mails print in the workshop's language, which starts as
      // the one its owner is using now.
      const locale = await getLocale()
      const org = await db.$transaction(async (tx) => {
        const created = await tx.organization.create({
          data: { name: data.name },
        })

        await tx.organizationMember.create({
          data: {
            userId,
            organizationId: created.id,
            role: 'owner',
          },
        })
        await saveInitialWorkshopLocale(tx, created.id, userId, locale)

        return created
      })

      // Auto-switch to the newly created organization
      const cookieStore = await cookies()
      cookieStore.set('active-org-id', org.id, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 24 * 365,
      })

      revalidatePath('/settings/team')
      return org
    },
    {
      // A new workshop belongs to the account, not to the workshop a phone's
      // session was minted for.
      accountLevel: true,
      requiredPermissions: [
        { action: PermissionAction.MANAGE, subject: PermissionSubject.SETTINGS },
      ],
      audit: ({ result }) => ({
        action: 'organization.create',
        entity: 'Organization',
        entityId: result.id,
        details: { key: 'organization_create', params: { name: result.name } },
        metadata: { organizationId: result.id },
      }),
    }
  )
}

export async function inviteMember(input: unknown) {
  return withAuth(
    async ({ userId, organizationId, role, isAdmin }) => {
      demoGuard()
      const data = inviteMemberSchema.parse(input)

      // Same rule as sendInvitation: admins bring people in, only the owner
      // hands out admin.
      const decision = canInvite({ role, isAdmin }, data.role)
      if (!decision.ok) throw new Error(decision.reason)

      const membership = await db.organizationMember.findFirst({
        where: { userId, organizationId },
        include: { organization: true },
      })
      if (!membership) throw new Error("You don't belong to an organization")

      // The same count the add-person dialog reads before it offers the form
      const seats = await memberSeats(organizationId)
      if (seats.full) {
        throw new FeatureGatedError(
          'maxUsers',
          'Team member limit reached. Upgrade your plan to add more members.',
          seats.limit
        )
      }

      // Whether this address already has an account decides what happens
      // next, but it is not something the caller gets told. The answer used
      // to come back as `userNotFound`, which let anyone with the permission
      // test addresses against the whole user table. Both paths now return
      // the same shape; the team page shows the person under members or
      // under pending, which is all the desk needs.
      const select = { id: true, emailVerified: true } as const
      const invitedUser =
        (await db.user.findFirst({ where: { email: data.email }, select })) ??
        // An account whose address was stored with capitals, before it was lower-cased.
        (await db.user.findFirst({ where: { email: sameEmail(data.email) }, select }))

      // An account joins on the spot only when its address has been proved,
      // or on an install that does not ask for proof. Otherwise the address
      // is a claim, and the person it reaches is the one the desk means;
      // they get the invitation mail and accept it, and an account that
      // merely typed the address gets nothing.
      const seatsDirectly =
        !!invitedUser && (invitedUser.emailVerified || !(await emailVerificationRequired()))
      if (!seatsDirectly) {
        const { roleLabel } = await createAndSendInvitation({
          organizationId,
          organizationName: membership.organization.name,
          invitedById: userId,
          email: data.email,
          role: data.role,
          roleId: data.roleId,
        })
        revalidatePath('/settings/team')
        return { invited: true, email: data.email, role: data.role, roleLabel }
      }

      const existingMembership = await db.organizationMember.findFirst({
        where: { userId: invitedUser.id, organizationId },
      })
      if (existingMembership) {
        throw new Error('This person is already on the team')
      }
      const roleLabel = (await customRoleName(organizationId, data.roleId)) ?? data.role

      // An invitation from before they had an account is settled by this.
      await db.$transaction([
        db.organizationMember.create({
          data: {
            userId: invitedUser.id,
            organizationId,
            role: data.role,
            roleId: data.roleId,
          },
        }),
        db.teamInvitation.deleteMany({
          where: { email: sameEmail(data.email), organizationId },
        }),
      ])

      // They are waiting for a mail as much as somebody new is. When it
      // cannot go out they are on the team all the same, which an install
      // without email relies on, and the dialog says to tell them.
      let mailed = true
      try {
        await sendAddedToTeamMail({
          organizationId,
          email: data.email,
          roleLabel,
          invitedById: userId,
        })
      } catch (error) {
        mailed = false
        console.error('[inviteMember] mail not sent:', error)
      }

      revalidatePath('/settings/team')
      return {
        invited: true,
        email: data.email,
        role: data.role,
        roleLabel,
        // Absent when the mail went out, so the answer then reads the same
        // as for an address with no account.
        ...(mailed ? {} : { mailNotSent: true }),
      }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.MANAGE, subject: PermissionSubject.SETTINGS },
      ],
      audit: ({ result }) => ({
        action: 'team.invite',
        entity: 'OrganizationMember',
        details: {
          key: 'team_sendInvitation',
          params: { email: result.email, role: result.roleLabel },
        },
        metadata: { email: result.email, role: result.role },
      }),
    }
  )
}

export async function updateMemberRole(input: unknown) {
  return withAuth(
    async ({ userId, organizationId }) => {
      demoGuard()
      const data = updateMemberRoleSchema.parse(input)

      const membership = await db.organizationMember.findFirst({
        where: { userId, organizationId },
      })
      if (!membership) throw new Error("You don't belong to an organization")
      if (membership.role !== 'owner') throw new Error('Only the owner can change roles')

      const target = await db.organizationMember.findFirst({
        where: { id: data.memberId, organizationId },
      })
      if (!target) throw new Error('Member not found')
      if (target.role === 'owner') throw new Error("Cannot change the owner's role")

      await db.organizationMember.update({
        where: { id: data.memberId },
        data: { role: data.role },
      })

      revalidatePath('/settings/team')
      return { updated: true, memberId: data.memberId, role: data.role }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.MANAGE, subject: PermissionSubject.SETTINGS },
      ],
      audit: ({ result }) => ({
        action: 'team.updateRole',
        entity: 'OrganizationMember',
        entityId: result.memberId,
        details: { key: 'team_updateRole', params: { role: result.role } },
        metadata: { memberId: result.memberId, role: result.role },
      }),
    }
  )
}

export async function removeMember(memberId: string) {
  return withAuth(
    async ({ userId, organizationId }) => {
      demoGuard()
      const membership = await db.organizationMember.findFirst({
        where: { userId, organizationId },
      })
      if (!membership) throw new Error("You don't belong to an organization")
      if (membership.role === 'member') throw new Error('Only owners and admins can remove members')

      const target = await db.organizationMember.findFirst({
        where: { id: memberId, organizationId },
        include: { user: { select: { name: true, email: true } } },
      })
      if (!target) throw new Error('Member not found')
      if (target.role === 'owner') throw new Error('Cannot remove the owner')
      if (target.userId === userId) throw new Error('Cannot remove yourself')

      /**
       * Taking somebody off the team takes their technician standing with it.
       *
       * Deleting the membership alone left an active technician row pointing at
       * an account that no longer belonged to the workshop. It kept drawing on
       * the work board, it held onto their phone number so they could never be
       * added back, and their session stayed live because nothing had revoked
       * it. Removing somebody has to mean removing them.
       *
       * The technician row is deactivated rather than deleted, as everywhere
       * else, so the jobs and hours they did still have an author.
       */
      await setTechnicianStanding(organizationId, target.userId, false)
      await revokeTechnicianCredentials(organizationId, target.userId)

      await db.organizationMember.delete({ where: { id: memberId } })

      revalidatePath('/settings/team')
      revalidatePath('/work-board')
      return { removed: true, memberId, name: target.user?.name || target.user?.email || memberId }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.MANAGE, subject: PermissionSubject.SETTINGS },
      ],
      audit: ({ result }) => ({
        action: 'team.removeMember',
        entity: 'OrganizationMember',
        entityId: result.memberId,
        details: { key: 'team_removeMember', params: { name: result.name } },
        metadata: { memberId: result.memberId },
      }),
    }
  )
}
