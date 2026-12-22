import { describe, expect, it } from 'vitest'
import { uniqueFiles } from '@/lib/unique-files'

const file = (fileUrl: string) => ({ fileName: 'image.jpg', fileUrl })

describe('uniqueFiles', () => {
  it('keeps two photos that were uploaded under one name', () => {
    const photos = [file('/files/org/services/a.jpg'), file('/files/org/services/b.jpg')]
    expect(uniqueFiles(photos)).toEqual(photos)
  })

  it('keeps one of a photo and its copy from the quote', () => {
    const own = file('/api/protected/files/org/services/a.jpg')
    const copy = file('/api/protected/files/org/quotes/a.jpg')
    expect(uniqueFiles([own, copy])).toEqual([own])
  })
})
