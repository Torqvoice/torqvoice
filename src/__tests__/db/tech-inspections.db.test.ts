/**
 * Inspections from the technician app, on a real PostgreSQL
 * (`npm run test:db` with E2E_DATABASE_URL set).
 *
 * The app keeps what it could not send and sends it again later, so its
 * writes arrive twice, late, or after somebody at the desk got there first.
 * What holds that together is the database's own locks and conditions, which
 * a mocked client cannot say anything about, so this drives the routes
 * against a real one: whose inspection it is, one per job, a check saved
 * field by field, a photo sent twice, completing, and reopening.
 *
 * It makes workshops of its own and removes them again; it empties nothing.
 */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const url = process.env.E2E_DATABASE_URL ?? ''
const databaseName = url.split('/').pop()?.split('?')[0]?.toLowerCase() ?? ''
if (url && !/test|e2e/.test(databaseName)) {
  throw new Error(
    `Refusing to use database "${databaseName}": its name must say test or e2e, like the rest of this suite.`
  )
}
process.env.DATABASE_URL = url

type Ctx = {
  userId: string
  organizationId: string
  role: string
  isSuperAdmin: boolean
  isAdmin: boolean
  technicianIds: string[]
}
const who = vi.hoisted(() => ({ ctx: null as unknown }))
const files = vi.hoisted(() => ({ root: '' }))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [] }),
}))
vi.mock('@/lib/upload-root', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/upload-root')>()),
  uploadsRoot: () => files.root,
  uploadsRoots: () => [files.root],
}))
vi.mock('@/lib/with-api-auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/with-api-auth')>()),
  withApiAuth: async (_request: Request, handler: (ctx: unknown) => Promise<Response>) =>
    handler(who.ctx),
}))

const stamp = randomUUID().slice(0, 8)

let isGeneratedName: typeof import('@/lib/files/manager')['isGeneratedName']
let db: typeof import('@/lib/db')['db']
let list: typeof import('@/app/api/v1/tech/inspections/route')
let checklists: typeof import('@/app/api/v1/tech/inspections/checklists/route')
let one: typeof import('@/app/api/v1/tech/inspections/[id]/route')
let check: typeof import('@/app/api/v1/tech/inspections/[id]/items/[itemId]/route')
let photos: typeof import('@/app/api/v1/tech/inspections/[id]/items/[itemId]/photos/route')
let inspectionFiles: typeof import('@/app/api/v1/tech/inspections/[id]/files/route')
let oneFile: typeof import('@/app/api/v1/tech/inspections/[id]/files/[fileId]/route')
let complete: typeof import('@/app/api/v1/tech/inspections/[id]/complete/route')
let reopen: typeof import('@/app/api/v1/tech/inspections/[id]/reopen/route')
let map: typeof import('@/app/api/v1/tech/inspections/[id]/items/[itemId]/map/route')
let marks: typeof import('@/app/api/v1/tech/inspections/[id]/items/[itemId]/map/marks/route')
let oneMark: typeof import('@/app/api/v1/tech/inspections/[id]/items/[itemId]/map/marks/[markId]/route')
let jobs: typeof import('@/app/api/v1/tech/jobs/route')
let oneJob: typeof import('@/app/api/v1/tech/jobs/[id]/route')

let orgId: string
let anna: Ctx
let ben: Ctx
let stranger: Ctx
let templateId: string

async function makeWorkshop(name: string) {
  return db.organization.create({ data: { name: `ZZ ${name} ${stamp}` } })
}

async function makeTechnician(organizationId: string, name: string): Promise<Ctx> {
  const user = await db.user.create({
    data: { name: `${name} ${stamp}`, email: `insp-${name}-${stamp}@example.com` },
  })
  await db.organizationMember.create({
    data: { userId: user.id, organizationId, role: 'member' },
  })
  const technician = await db.technician.create({
    data: { name, organizationId, userId: user.id },
  })
  return {
    userId: user.id,
    organizationId,
    role: 'member',
    isSuperAdmin: false,
    isAdmin: false,
    technicianIds: [technician.id],
  }
}

async function makeJob(tech: Ctx, data: Record<string, unknown> = {}) {
  const vehicle = await db.vehicle.create({
    data: {
      make: 'ZZ Toyota',
      model: 'Hilux',
      year: 2018,
      mileage: 100_000,
      licensePlate: 'AB12345',
      userId: tech.userId,
      organizationId: tech.organizationId,
    },
  })
  const job = await db.serviceRecord.create({
    data: {
      title: 'ZZ inspection',
      status: 'pending',
      serviceDate: new Date(),
      vehicleId: vehicle.id,
      technicianId: tech.technicianIds[0],
      organizationId: tech.organizationId,
      ...data,
    },
  })
  return { id: job.id, vehicleId: vehicle.id }
}

const BASE = 'https://app.test/api/v1/tech'
const as = (ctx: Ctx) => {
  who.ctx = ctx
}
const get = (q = '') => new Request(`${BASE}/x${q}`, { headers: { 'accept-language': 'en' } })
const send = (method: string, body?: unknown) =>
  new Request(`${BASE}/x`, {
    method,
    headers: { 'content-type': 'application/json', 'accept-language': 'en' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const p = <T>(params: T) => ({ params: Promise.resolve(params) })

async function answer(res: Response) {
  const body = await res.json()
  return { status: res.status, data: body.data, error: body.error }
}

async function start(tech: Ctx, jobId: string, mileage?: number) {
  as(tech)
  return answer(await list.POST(send('POST', { jobId, checklistId: templateId, mileage })))
}

async function open(tech: Ctx, id: string) {
  as(tech)
  return answer(await one.GET(get(), p({ id })))
}

/** A started inspection, and its checks by name. */
async function started(tech: Ctx = anna) {
  const job = await makeJob(tech)
  const { data } = await start(tech, job.id)
  const inspection = (await open(tech, data.id)).data
  const id = (name: string): string =>
    inspection.items.find((i: { name: string }) => i.name === name).id
  return { job, id: data.id as string, items: id }
}

async function save(id: string, itemId: string, body: unknown) {
  return answer(await check.PATCH(send('PATCH', body), p({ id, itemId })))
}

// The smallest picture sharp reads.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)
function upload(content: Buffer | string, type: string, uploadId?: string, name = 'photo.png') {
  const form = new FormData()
  form.set('file', new File([new Uint8Array(Buffer.from(content))], name, { type }))
  if (uploadId) form.set('uploadId', uploadId)
  return new Request(`${BASE}/x`, { method: 'POST', body: form })
}
const onDisk = (fileUrl: string) =>
  existsSync(path.join(files.root, orgId, 'services', path.basename(fileUrl)))

beforeAll(async () => {
  files.root = await mkdtemp(path.join(tmpdir(), 'tech-inspections-'))
  db = (await import('@/lib/db')).db
  isGeneratedName = (await import('@/lib/files/manager')).isGeneratedName
  list = await import('@/app/api/v1/tech/inspections/route')
  checklists = await import('@/app/api/v1/tech/inspections/checklists/route')
  one = await import('@/app/api/v1/tech/inspections/[id]/route')
  check = await import('@/app/api/v1/tech/inspections/[id]/items/[itemId]/route')
  photos = await import('@/app/api/v1/tech/inspections/[id]/items/[itemId]/photos/route')
  inspectionFiles = await import('@/app/api/v1/tech/inspections/[id]/files/route')
  oneFile = await import('@/app/api/v1/tech/inspections/[id]/files/[fileId]/route')
  complete = await import('@/app/api/v1/tech/inspections/[id]/complete/route')
  reopen = await import('@/app/api/v1/tech/inspections/[id]/reopen/route')
  map = await import('@/app/api/v1/tech/inspections/[id]/items/[itemId]/map/route')
  marks = await import('@/app/api/v1/tech/inspections/[id]/items/[itemId]/map/marks/route')
  oneMark = await import(
    '@/app/api/v1/tech/inspections/[id]/items/[itemId]/map/marks/[markId]/route'
  )
  jobs = await import('@/app/api/v1/tech/jobs/route')
  oneJob = await import('@/app/api/v1/tech/jobs/[id]/route')

  orgId = (await makeWorkshop('home')).id
  anna = await makeTechnician(orgId, 'anna')
  ben = await makeTechnician(orgId, 'ben')
  stranger = await makeTechnician((await makeWorkshop('other')).id, 'stranger')
  const template = await db.inspectionTemplate.create({
    data: {
      name: 'ZZ Yearly check',
      organizationId: orgId,
      isDefault: true,
      severityScale: 'eu',
      country: 'NO',
      sections: {
        create: [
          {
            name: 'Brakes',
            code: '1',
            sortOrder: 0,
            items: {
              create: [
                {
                  name: 'Brake pads',
                  code: '1.1',
                  sortOrder: 0,
                  required: true,
                  photoRequired: true,
                  defectSuggestions: ['Worn to the metal'],
                },
                {
                  name: 'Tread depth',
                  sortOrder: 1,
                  inputType: 'measurement',
                  unit: 'mm',
                  minValue: 1.6,
                  allowNotApplicable: false,
                },
              ],
            },
          },
          {
            name: 'Body',
            sortOrder: 1,
            items: {
              create: [
                { name: 'Fuel', sortOrder: 0, inputType: 'choice', choices: ['Petrol', 'Diesel'] },
                { name: 'Damage', sortOrder: 1, inputType: 'condition_map' },
              ],
            },
          },
        ],
      },
    },
  })
  templateId = template.id
})

afterAll(async () => {
  const orgs = await db.organization.findMany({
    where: { name: { startsWith: 'ZZ ', endsWith: stamp } },
    select: { id: true },
  })
  const ids = orgs.map((o) => o.id)
  await db.auditLog.deleteMany({ where: { organizationId: { in: ids } } })
  await db.serviceRecord.deleteMany({ where: { organizationId: { in: ids } } })
  await db.inspection.deleteMany({ where: { organizationId: { in: ids } } })
  await db.organization.deleteMany({ where: { id: { in: ids } } })
  await db.user.deleteMany({
    where: { email: { startsWith: 'insp-', endsWith: `-${stamp}@example.com` } },
  })
  await db.$disconnect()
  await rm(files.root, { recursive: true, force: true })
})

beforeEach(() => as(anna))

describe('starting an inspection on a job', () => {
  it('copies the checklist, puts it on the job and keeps the reading in one place', async () => {
    const job = await makeJob(anna, { status: 'scheduled' })
    const { status, data } = await start(anna, job.id, 123_456)
    expect(status).toBe(201)

    const inspection = (await open(anna, data.id)).data
    expect(inspection).toMatchObject({
      status: 'in_progress',
      name: 'ZZ Yearly check',
      scale: 'eu',
      country: 'NO',
      mileage: 123_456,
      job: { id: job.id },
    })
    expect(inspection.items.map((i: { name: string }) => i.name)).toEqual([
      'Brake pads',
      'Tread depth',
      'Fuel',
      'Damage',
    ])
    // The workshop's own phrase first, taking whatever grade is chosen.
    expect(inspection.items[0].suggestions[0]).toEqual({
      text: 'Worn to the metal',
      severity: null,
      source: 'workshop',
    })

    const row = await db.serviceRecord.findUniqueOrThrow({
      where: { id: job.id },
      include: { vehicle: true },
    })
    expect(row).toMatchObject({ inspectionId: data.id, mileage: 123_456, status: 'pending' })
    expect(row.vehicle?.mileage).toBe(123_456)
    expect(
      await db.auditLog.count({ where: { action: 'inspection.create', entityId: data.id } })
    ).toBe(1)
  })

  it('leaves a reading the job already had alone', async () => {
    const job = await makeJob(anna, { mileage: 110_000 })
    await start(anna, job.id, 123_456)
    const row = await db.serviceRecord.findUniqueOrThrow({ where: { id: job.id } })
    expect(row.mileage).toBe(110_000)
  })

  it('gives a job one inspection however many start it at once', async () => {
    const job = await makeJob(anna)
    const all = await Promise.all([1, 2, 3, 4].map(() => start(anna, job.id)))
    expect(all.map((a) => a.status).sort()).toEqual([201, 409, 409, 409])
    const made = all.find((a) => a.status === 201)
    for (const refused of all.filter((a) => a.status === 409)) {
      expect(refused.error.details).toEqual({ reason: 'exists', inspectionId: made?.data.id })
    }
    expect(await db.inspection.count({ where: { vehicleId: job.vehicleId } })).toBe(1)
  })

  it('refuses a job, a checklist or a workshop that is not theirs', async () => {
    const job = await makeJob(anna)
    expect((await start(ben, job.id)).status).toBe(404)
    expect((await start(stranger, job.id)).status).toBe(404)
    const theirs = await makeJob(stranger)
    // Their own job, another workshop's checklist.
    expect((await start(stranger, theirs.id)).status).toBe(404)
    expect(await db.inspection.count({ where: { vehicleId: theirs.vehicleId } })).toBe(0)
  })
})

describe('whose inspection it is', () => {
  it('opens for whoever is on the job, helpers and admins included, and nobody else', async () => {
    const { id, job, items } = await started()
    expect((await open(ben, id)).status).toBe(404)
    expect((await open(stranger, id)).status).toBe(404)
    expect((await save(id, items('Fuel'), { textValue: 'Diesel' })).status).toBe(404)

    expect((await open({ ...ben, isAdmin: true }, id)).status).toBe(200)
    expect((await open({ ...stranger, isAdmin: true }, id)).status).toBe(404)

    await db.serviceRecordHelper.create({
      data: { organizationId: orgId, serviceRecordId: job.id, technicianId: ben.technicianIds[0] },
    })
    expect((await open(ben, id)).status).toBe(200)
  })

  it('lists the unfinished ones, and says which job each is for', async () => {
    const { id, job } = await started()
    const vehicle = await db.vehicle.findUniqueOrThrow({ where: { id: job.vehicleId } })
    const planned = (startDateTime: Date | null) =>
      db.inspection.create({
        data: {
          organizationId: orgId,
          vehicleId: vehicle.id,
          templateId,
          technicianId: anna.technicianIds[0],
          startDateTime,
        },
      })
    const alone = await planned(null)
    const nextWeek = await planned(new Date(Date.now() + 7 * 86_400_000))

    as(anna)
    const { data } = await answer(await list.GET(get()))
    const byId = new Map(data.inspections.map((i: { id: string }) => [i.id, i]))
    expect(byId.get(id)).toMatchObject({ jobId: job.id, total: 4, inspected: 0 })
    expect(byId.get(alone.id)).toMatchObject({ jobId: null })
    expect(byId.has(nextWeek.id)).toBe(false)

    as(ben)
    const other = await answer(await list.GET(get()))
    const theirs = other.data.inspections.map((i: { id: string }) => i.id)
    expect(theirs).not.toContain(id)
    expect(theirs).not.toContain(alone.id)
  })

  it('is summed up on the job and in the job list', async () => {
    const { id, job, items } = await started()
    await save(id, items('Fuel'), { condition: 'attention', notes: 'Smells' })
    const summary = {
      id,
      status: 'in_progress',
      name: 'ZZ Yearly check',
      total: 4,
      inspected: 1,
      attention: 1,
      result: 'pass_minor',
    }
    const jobList = (await answer(await jobs.GET(get()))).data.jobs
    expect(jobList.find((j: { id: string }) => j.id === job.id).inspection).toMatchObject(summary)
    const detail = (await answer(await oneJob.GET(get(), p({ id: job.id })))).data
    expect(detail.inspection).toMatchObject(summary)
  })
})

describe('the checklists', () => {
  it('offers the default first and installs the built-in ones once', async () => {
    as(anna)
    const both = await Promise.all([checklists.GET(get()), checklists.GET(get())])
    const [first, second] = await Promise.all(both.map(answer))
    expect(first.data.checklists.length).toBeGreaterThan(3)
    expect(second.data.checklists.length).toBe(first.data.checklists.length)
    expect(first.data.checklists[0]).toMatchObject({ id: templateId, isDefault: true, checks: 4 })
    const names = first.data.checklists.map((c: { name: string }) => c.name)
    expect(new Set(names).size).toBe(names.length)
  })
})

describe('grading a check', () => {
  it('changes only what it names', async () => {
    const { id, items } = await started()
    const pads = items('Brake pads')
    await save(id, pads, { condition: 'fail', notes: '  Worn  ' })
    const after = await save(id, pads, { condition: 'dangerous' })
    expect(after.data.item).toMatchObject({ condition: 'dangerous', notes: 'Worn' })
    const cleared = await save(id, pads, { condition: 'not_inspected', notes: '' })
    expect(cleared.data.item).toMatchObject({ condition: 'not_inspected', notes: null })
    const reading = await save(id, items('Tread depth'), { measuredValue: 1.2, condition: 'fail' })
    expect(reading.data.item).toMatchObject({ measuredValue: 1.2, condition: 'fail' })
  })

  it('refuses what the check does not take', async () => {
    const { id, items } = await started()
    const tread = items('Tread depth')
    expect((await save(id, tread, { condition: 'not_applicable' })).status).toBe(400)
    expect((await save(id, tread, { condition: 'superb' })).status).toBe(400)
    expect((await save(id, tread, {})).status).toBe(400)
    expect((await save(id, items('Fuel'), { textValue: 'Steam' })).status).toBe(400)
    expect((await save(id, items('Fuel'), { textValue: 'Diesel' })).status).toBe(200)

    // A check of another inspection, through one that is theirs.
    const another = await started()
    expect((await save(id, another.items('Fuel'), { textValue: 'Petrol' })).status).toBe(404)

    await db.inspection.update({ where: { id }, data: { severityScale: 'basic' } })
    expect((await save(id, items('Brake pads'), { condition: 'dangerous' })).status).toBe(400)
  })
})

describe('photos of a check', () => {
  it('keeps one however often the phone sends it, also at the same moment', async () => {
    const { id, items } = await started()
    const itemId = items('Brake pads')
    const uploadId = randomUUID()
    const post = () => photos.POST(upload(PNG, 'image/png', uploadId), p({ id, itemId }))
    const first = await Promise.all([post(), post(), post()].map(async (r) => answer(await r)))
    for (const a of first) expect(a.data.imageUrls).toHaveLength(1)
    const again = await answer(await post())
    expect(again).toMatchObject({ status: 200, data: { url: first[0].data.url } })
    expect(onDisk(again.data.url)).toBe(true)
    // Named as every upload is, or the sweep of unused files would pass it by.
    expect(isGeneratedName(path.basename(again.data.url))).toBe(true)

    const other = await answer(
      await photos.POST(upload(PNG, 'image/png', randomUUID()), p({ id, itemId }))
    )
    expect(other.data.imageUrls).toHaveLength(2)

    // The same id on another check is another photo, not the first one's file.
    const elsewhere = await answer(
      await photos.POST(upload(PNG, 'image/png', uploadId), p({ id, itemId: items('Fuel') }))
    )
    expect(elsewhere.data.url).not.toBe(first[0].data.url)
  })

  it('says yes to a photo that did arrive, after the inspection was completed', async () => {
    const { id, items } = await started()
    const itemId = items('Fuel')
    const uploadId = randomUUID()
    await photos.POST(upload(PNG, 'image/png', uploadId), p({ id, itemId }))
    await db.inspection.update({ where: { id }, data: { status: 'completed' } })
    const repeat = await photos.POST(upload(PNG, 'image/png', uploadId), p({ id, itemId }))
    expect(repeat.status).toBe(200)
    const late = await answer(
      await photos.POST(upload(PNG, 'image/png', randomUUID()), p({ id, itemId }))
    )
    expect(late).toMatchObject({ status: 409, error: { details: { reason: 'completed' } } })
  })

  it('takes a photo off, and is fine with one already gone', async () => {
    const { id, items } = await started()
    const itemId = items('Fuel')
    const { data } = await answer(
      await photos.POST(upload(PNG, 'image/png', randomUUID()), p({ id, itemId }))
    )
    const off = () => photos.DELETE(get(`?url=${encodeURIComponent(data.url)}`), p({ id, itemId }))
    expect((await answer(await off())).data.imageUrls).toEqual([])
    expect((await off()).status).toBe(200)
    expect(onDisk(data.url)).toBe(false)
  })

  it('refuses a file that is not a photo, and the twenty-first', async () => {
    const { id, items } = await started()
    const itemId = items('Fuel')
    const fake = await photos.POST(upload('not a photo', 'image/jpeg'), p({ id, itemId }))
    expect(fake.status).toBe(400)
    await db.inspectionItem.update({
      where: { id: itemId },
      data: { imageUrls: Array.from({ length: 20 }, (_, i) => `/x/${i}.jpg`) },
    })
    const full = await answer(await photos.POST(upload(PNG, 'image/png'), p({ id, itemId })))
    expect(full).toMatchObject({ status: 409, error: { details: { reason: 'limit' } } })
  })
})

describe('files on the inspection', () => {
  it('files a PDF once, hidden from the customer, and removes it', async () => {
    const { id } = await started()
    const uploadId = randomUUID()
    const post = () =>
      inspectionFiles.POST(
        upload('%PDF-1.7\n%%EOF', 'application/pdf', uploadId, 'Alignment report.pdf'),
        p({ id })
      )
    const [a, b] = await Promise.all([post(), post()].map(async (r) => answer(await r)))
    expect(a.data.file.id).toBe(b.data.file.id)
    expect(a.data.file).toMatchObject({ fileName: 'Alignment report.pdf', category: 'document' })
    const rows = await db.inspectionAttachment.findMany({ where: { inspectionId: id } })
    expect(rows).toHaveLength(1)
    expect(rows[0].includeInReport).toBe(false)

    const fake = await inspectionFiles.POST(upload('hello', 'application/pdf'), p({ id }))
    expect(fake.status).toBe(400)

    // Sent from the phone's own copy, whose name says nothing.
    const form = new FormData()
    form.set(
      'file',
      new File(['%PDF-1.7\n%%EOF'], `${randomUUID()}.pdf`, { type: 'application/pdf' })
    )
    form.set('name', 'Brake test, axle 1.pdf')
    const request = new Request('http://x/', { method: 'POST', body: form })
    const named = await answer(await inspectionFiles.POST(request, p({ id })))
    expect(named.data.file.fileName).toBe('Brake test, axle 1.pdf')
    await oneFile.DELETE(send('DELETE'), p({ id, fileId: named.data.file.id }))

    // Room for one more, and two different ones at the same moment.
    await db.inspectionAttachment.createMany({
      data: Array.from({ length: 18 }, (_, i) => ({
        fileName: `${i}.pdf`,
        fileUrl: `/x/${i}.pdf`,
        fileType: 'application/pdf',
        fileSize: 1,
        category: 'document',
        inspectionId: id,
      })),
    })
    const last = () =>
      inspectionFiles.POST(
        upload('%PDF-1.7\n%%EOF', 'application/pdf', randomUUID(), 'Last.pdf'),
        p({ id })
      )
    const both = await Promise.all([last(), last()])
    expect(both.map((r) => r.status).sort()).toEqual([201, 409])
    expect(await db.inspectionAttachment.count({ where: { inspectionId: id } })).toBe(20)
    await db.inspectionAttachment.deleteMany({
      where: { inspectionId: id, id: { not: a.data.file.id } },
    })

    as(ben)
    const params = p({ id, fileId: a.data.file.id })
    expect((await oneFile.DELETE(send('DELETE'), params)).status).toBe(404)
    as(anna)
    expect((await oneFile.DELETE(send('DELETE'), params)).status).toBe(200)
    expect(await db.inspectionAttachment.count({ where: { inspectionId: id } })).toBe(0)
  })
})

describe('the condition map of a check', () => {
  const dent = {
    bodyType: 'pickup',
    view: 'left',
    panel: 'left_front_door',
    x: 0.5,
    y: 0.5,
    kind: 'dent',
  }

  it('draws, changes and removes a mark on that check', async () => {
    const { id, items } = await started()
    const itemId = items('Damage')
    const added = await answer(await marks.POST(send('POST', dent), p({ id, itemId })))
    expect(added).toMatchObject({ status: 201, data: { marks: [{ editable: true, number: 1 }] } })
    const row = await db.conditionMark.findUniqueOrThrow({ where: { id: added.data.id } })
    expect(row).toMatchObject({ inspectionId: id, inspectionItemId: itemId, serviceRecordId: null })

    const shown = (await answer(await map.GET(get(), p({ id, itemId })))).data
    expect(shown.sheet.panels.length).toBeGreaterThan(5)
    expect(shown.marks).toHaveLength(1)
    const read = (await answer(await one.GET(get(), p({ id })))).data
    const counts = read.items.map((i: { name: string; markCount: number }) => [i.name, i.markCount])
    expect(Object.fromEntries(counts)).toMatchObject({ Damage: 1, Fuel: 0 })

    const params = p({ id, itemId, markId: added.data.id })
    const changed = await answer(await oneMark.PATCH(send('PATCH', { severity: 'major' }), params))
    expect(changed.data.marks[0].severity).toBe('major')
    expect((await answer(await oneMark.DELETE(send('DELETE'), params))).data.marks).toEqual([])
  })

  it('draws a mark once however often the phone sends it', async () => {
    const { id, items } = await started()
    const params = p({ id, itemId: items('Damage') })
    const uploadId = randomUUID()
    const post = (body = {}) =>
      marks.POST(send('POST', { ...dent, uploadId, ...body }), params).then(answer)
    const sent = await Promise.all([post(), post(), post()])
    expect(sent.map((r) => r.status).sort()).toEqual([200, 200, 201])
    // Changed before it was sent again: the change counts.
    const again = await post({ severity: 'major', note: 'By the handle' })
    expect(again.data.marks).toMatchObject([
      { id: sent[0].data.id, severity: 'major', note: 'By the handle' },
    ])
    expect((await post({ uploadId: randomUUID() })).data.marks).toHaveLength(2)
  })

  it('is closed with the inspection, and is on no other kind of check', async () => {
    const { id, items } = await started()
    const plain = p({ id, itemId: items('Fuel') })
    expect((await map.GET(get(), plain)).status).toBe(404)
    await db.inspection.update({ where: { id }, data: { status: 'completed' } })
    const late = await marks.POST(send('POST', dent), p({ id, itemId: items('Damage') }))
    expect(late.status).toBe(409)
  })
})

describe('completing', () => {
  it('names what is outstanding, then finishes with an inspector and closes the checks', async () => {
    const { id, items } = await started()
    const finish = async () => answer(await complete.POST(send('POST'), p({ id })))
    const pads = items('Brake pads')

    const ungraded = await finish()
    expect(ungraded).toMatchObject({ status: 409, error: { code: 'checks_outstanding' } })
    expect(ungraded.error.details.blockers).toMatchObject([{ id: pads, reason: 'missing-grade' }])

    await save(id, pads, { condition: 'fail', notes: 'Worn' })
    expect((await finish()).error.details.blockers).toMatchObject([
      { id: pads, reason: 'missing-photo' },
    ])

    await photos.POST(upload(PNG, 'image/png'), p({ id, itemId: pads }))
    const done = await finish()
    expect(done).toMatchObject({
      status: 200,
      data: { inspection: { status: 'completed', result: 'fail', fail: 1 } },
    })
    const row = await db.inspection.findUniqueOrThrow({ where: { id } })
    expect(row.inspectorName).toBe('anna')
    expect(row.designSnapshotId).toBeTruthy()

    // Sent twice, it is finished once.
    expect((await finish()).status).toBe(200)
    const again = await db.inspection.findUniqueOrThrow({ where: { id } })
    expect(again.completedAt).toEqual(row.completedAt)
    expect(
      await db.auditLog.count({ where: { action: 'inspection.complete', entityId: id } })
    ).toBe(1)

    const late = await save(id, pads, { notes: 'Changed my mind' })
    expect(late).toMatchObject({ status: 409, error: { details: { reason: 'completed' } } })
    const notes = await one.PATCH(send('PATCH', { notes: 'Late' }), p({ id }))
    expect(notes.status).toBe(409)

    const back = await answer(await reopen.POST(send('POST'), p({ id })))
    expect(back.data.inspection).toMatchObject({ status: 'in_progress', completedAt: null })
    expect((await save(id, pads, { notes: 'Changed my mind' })).status).toBe(200)
  })
})

describe('completing while a phone changes a check', () => {
  it('never issues a certificate without the photo it was issued on', async () => {
    for (let round = 0; round < 12; round++) {
      const { id, items } = await started()
      const itemId = items('Brake pads')
      await save(id, itemId, { condition: 'fail', notes: 'Worn' })
      const photo = await answer(await photos.POST(upload(PNG, 'image/png'), p({ id, itemId })))
      const query = `?url=${encodeURIComponent(photo.data.url)}`
      const [done, off] = await Promise.all([
        complete.POST(send('POST'), p({ id })),
        photos.DELETE(get(query), p({ id, itemId })),
      ])
      expect([done.status, off.status].sort()).toEqual([200, 409])
      const row = await db.inspection.findUniqueOrThrow({ where: { id }, include: { items: true } })
      const kept = row.items.find((i) => i.id === itemId)?.imageUrls.length
      expect([row.status, kept]).toEqual(
        done.status === 200 ? ['completed', 1] : ['in_progress', 0]
      )
    }
  })
})

describe('the reading and the remarks', () => {
  it('puts a reading typed wrong right on the job and the vehicle too', async () => {
    const job = await makeJob(anna)
    const { data } = await start(anna, job.id, 1_200_000)
    const res = await one.PATCH(
      send('PATCH', { mileage: 120_000, notes: ' Quiet car ' }),
      p({ id: data.id })
    )
    expect(res.status).toBe(200)
    const row = await db.serviceRecord.findUniqueOrThrow({
      where: { id: job.id },
      include: { vehicle: true, inspection: true },
    })
    expect(row.mileage).toBe(120_000)
    expect(row.vehicle?.mileage).toBe(120_000)
    expect(row.inspection).toMatchObject({ mileage: 120_000, notes: 'Quiet car' })
  })

  it('clears one there as well, so the right one can take its place', async () => {
    const job = await makeJob(anna)
    const { data } = await start(anna, job.id, 1_200_000)
    const change = (mileage: number | null) =>
      one.PATCH(send('PATCH', { mileage }), p({ id: data.id }))
    const readings = async () => {
      const row = await db.serviceRecord.findUniqueOrThrow({
        where: { id: job.id },
        include: { vehicle: true, inspection: true },
      })
      return [row.inspection?.mileage, row.mileage, row.vehicle?.mileage]
    }
    await change(null)
    expect(await readings()).toEqual([null, null, 100_000])
    await change(120_000)
    expect(await readings()).toEqual([120_000, 120_000, 120_000])

    // Several at once leave all three on the same one.
    await Promise.all([change(121_000), change(122_000), change(123_000)])
    const [mine, theirs, vehicles] = await readings()
    expect(theirs).toBe(mine)
    expect(vehicles).toBe(mine)
  })

  it('leaves a reading the desk typed since alone', async () => {
    const job = await makeJob(anna)
    const { data } = await start(anna, job.id, 120_000)
    await db.serviceRecord.update({ where: { id: job.id }, data: { mileage: 121_000 } })
    await one.PATCH(send('PATCH', { mileage: 119_000 }), p({ id: data.id }))
    const row = await db.serviceRecord.findUniqueOrThrow({ where: { id: job.id } })
    expect(row.mileage).toBe(121_000)
  })
})
