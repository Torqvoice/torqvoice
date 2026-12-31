'use server'

import { getCachedSession } from '@/lib/cached-session'
import { db } from '@/lib/db'
import { withAuth } from '@/lib/with-auth'
import { revokeTechnicianCredentials } from '@/features/team/Lib/revokeTechnicianCredentials'
import { stopTechnicianClocks } from '@/features/time-tracking/Lib/timeEntries'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { revalidatePath } from 'next/cache'
import { notificationBus } from '@/lib/notification-bus'
import { CANCELLED } from '@/features/work-order-statuses/Lib/stages'
import { createTechnicianSchema, updateTechnicianSchema } from '../Schema/workboardSchema'

export async function getTechnicians() {
  return withAuth(
    async ({ organizationId }) => {
      const technicians = await db.technician.findMany({
        where: { organizationId, isActive: true },
        orderBy: { sortOrder: 'asc' },
        select: {
          id: true,
          name: true,
          color: true,
          isActive: true,
          sortOrder: true,
          dailyCapacity: true,
          skills: true,
          userId: true,
          organizationId: true,
          createdAt: true,
          updatedAt: true,
          user: { select: { name: true, email: true } },
        },
      })

      /**
       * The account's name wins over the copy stored on the row.
       *
       * A technician row carries its own name, written once when the row was
       * made and never since. Rename somebody, or attach an existing row to a
       * different account, and the two drift: the work board went on calling
       * one member "Petter" while the team page called the same person John
       * Doe, and nobody could tell they were looking at one person.
       *
       * Only when a row belongs to an account. A board-only technician has no
       * account to ask, and the stored name is the only name there is.
       */
      return technicians.map(({ user, ...technician }) => ({
        ...technician,
        name: user?.name || user?.email || technician.name,
      }))
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.WORK_BOARD },
      ],
    }
  )
}

/**
 * A technician may only stand for somebody already in this workshop: the
 * account is what signs in to the technician app, and any id could be sent.
 */
async function assertMember(userId: string, organizationId: string) {
  const member = await db.organizationMember.findFirst({
    where: { userId, organizationId },
    select: { userId: true },
  })
  if (!member) throw new Error('That person is not a member of this workshop.')
}

export async function createTechnician(input: unknown) {
  return withAuth(
    async ({ organizationId }) => {
      const data = createTechnicianSchema.parse(input)

      // If userId provided, return existing technician instead of creating duplicate
      if (data.userId) {
        await assertMember(data.userId, organizationId)
        const existing = await db.technician.findFirst({
          where: { userId: data.userId, organizationId },
        })
        if (existing) return existing
      }

      const maxOrder = await db.technician.aggregate({
        where: { organizationId },
        _max: { sortOrder: true },
      })

      const technician = await db.technician.create({
        data: {
          name: data.name,
          color: data.color,
          skills: data.skills || null,
          userId: data.userId || null,
          sortOrder: (maxOrder._max.sortOrder ?? -1) + 1,
          organizationId,
        },
      })

      notificationBus.emit('workboard', {
        type: 'technician_created',
        organizationId,
        technician,
      })

      revalidatePath('/work-board')
      return technician
    },
    {
      requiredPermissions: [
        { action: PermissionAction.CREATE, subject: PermissionSubject.WORK_BOARD },
      ],
      audit: ({ result }) => ({
        action: 'technician.create',
        entity: 'Technician',
        entityId: result.id,
        details: { key: 'technician_create', params: { name: result.name } },
        metadata: { technicianId: result.id, technicianName: result.name },
      }),
    }
  )
}

export async function updateTechnician(input: unknown) {
  return withAuth(
    async ({ organizationId }) => {
      const data = updateTechnicianSchema.parse(input)
      const { id, skills, ...rest } = data
      // An emptied field means "no skills line", not a line of nothing.
      const updates = { ...rest, ...(skills !== undefined ? { skills: skills || null } : {}) }

      const current = await db.technician.findFirst({
        where: { id, organizationId },
        select: { userId: true },
      })
      if (!current) throw new Error('That technician is not part of this workshop.')

      // Only a new link: the dialog sends the account back with every save,
      // and one whose member has left must still be able to change.
      if (updates.userId && updates.userId !== current.userId) {
        await assertMember(updates.userId, organizationId)
      }

      // Prevent linking a user that's already linked to another technician
      if (updates.userId) {
        const existing = await db.technician.findFirst({
          where: { userId: updates.userId, organizationId, id: { not: id } },
        })
        if (existing) {
          throw new Error(`This user is already linked to technician "${existing.name}"`)
        }
      }

      const technician = await db.technician.updateMany({
        where: { id, organizationId },
        data: updates,
      })

      // Sync denormalized techName on related service records when name changes
      if (updates.name) {
        await db.serviceRecord.updateMany({
          where: { technicianId: id, organizationId },
          data: { techName: updates.name },
        })
      }

      notificationBus.emit('workboard', {
        type: 'technician_updated',
        organizationId,
        technicianId: id,
      })

      revalidatePath('/work-board')
      return { ...technician, technicianId: id }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.WORK_BOARD },
      ],
      audit: ({ result }) => ({
        action: 'technician.update',
        entity: 'Technician',
        entityId: result.technicianId,
        details: { key: 'technician_update', params: { id: result.technicianId } },
        metadata: { technicianId: result.technicianId },
      }),
    }
  )
}

export async function deleteTechnician(id: string) {
  return withAuth(
    async ({ organizationId, userId: callerId }) => {
      /**
       * Deactivated, not deleted.
       *
       * TimeEntry cascades from Technician, so a hard delete took every hour
       * that person had ever clocked with them. The service records survived,
       * because those only null the reference, which made it worse: the work
       * stayed and the evidence for what it cost disappeared. In Germany those
       * are statutory records.
       *
       * Deactivating looks identical from here, because the board only ever
       * reads active technicians, and it is what every other removal path in
       * the product already does.
       */
      const target = await db.technician.findFirst({
        where: { id, organizationId },
        select: { id: true, userId: true, name: true, user: { select: { name: true } } },
      })
      if (!target) throw new Error('That technician is not part of this workshop.')

      await db.technician.update({ where: { id: target.id }, data: { isActive: false } })
      await stopTechnicianClocks({ organizationId, technicianId: target.id })
      // Same revocation as removing them from the team, so a phone in
      // somebody's pocket stops working here too. Your own row signs your
      // phone out, not the browser you are standing in.
      const current = target.userId === callerId ? await getCachedSession() : null
      await revokeTechnicianCredentials(organizationId, target.userId, {
        keepSessionToken: current?.session?.token ?? null,
      })

      notificationBus.emit('workboard', {
        type: 'technician_removed',
        organizationId,
        technicianId: id,
      })

      revalidatePath('/work-board')
      // Board-only technicians are listed on the team page too, and that is now
      // where they can be removed from.
      revalidatePath('/settings/team')
      return { success: true, technicianId: id, name: target.user?.name || target.name }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.DELETE, subject: PermissionSubject.WORK_BOARD },
      ],
      audit: ({ result }) => ({
        action: 'technician.delete',
        entity: 'Technician',
        entityId: result.technicianId,
        details: { key: 'technician_delete', params: { name: result.name } },
        metadata: { technicianId: result.technicianId },
      }),
    }
  )
}

/**
 * The jobs a new default technician is offered: still open, and with nobody
 * on them. A finished job keeps who did it, and a mechanic whose name was
 * typed by hand is somebody.
 */
function openJobsWithoutTechnician(organizationId: string) {
  return {
    organizationId,
    technicianId: null,
    status: { notIn: ['completed', CANCELLED] },
    OR: [{ techName: null }, { techName: '' }],
  }
}

export async function countUnassignedWorkOrders() {
  return withAuth(
    async ({ organizationId }) => ({
      count: await db.serviceRecord.count({ where: openJobsWithoutTechnician(organizationId) }),
    }),
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}

export async function assignTechToUnassignedWorkOrders(technicianId: string) {
  return withAuth(
    async ({ organizationId }) => {
      const technician = await db.technician.findFirst({
        where: { id: technicianId, organizationId, isActive: true },
        select: { id: true, name: true },
      })

      if (!technician) throw new Error('Technician not found')

      const result = await db.serviceRecord.updateMany({
        where: openJobsWithoutTechnician(organizationId),
        data: {
          technicianId: technician.id,
          techName: technician.name,
        },
      })

      revalidatePath('/work-board')
      return { updated: result.count }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.UPDATE, subject: PermissionSubject.SERVICES },
      ],
    }
  )
}

export async function getOrgMembers() {
  return withAuth(async ({ organizationId }) => {
    const members = await db.organizationMember.findMany({
      where: { organizationId },
      select: {
        userId: true,
        user: { select: { id: true, name: true, email: true } },
      },
    })
    return members.map((m) => ({
      id: m.user.id,
      name: m.user.name,
      email: m.user.email,
    }))
  })
}
