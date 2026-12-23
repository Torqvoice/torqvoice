import { expect, request, test } from '@playwright/test'

/**
 * The technician app signs in on the same endpoint as a browser, and is not
 * one: no cookies and no Origin header. Anything that makes the server take
 * it for a browser refuses it before the password is even looked at, so a
 * wrong password being called wrong is the proof that it got that far.
 */
test('the technician app reaches the password check without an origin', async ({ baseURL }) => {
  const app = await request.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
    userAgent: 'okhttp/4.12.0',
  })
  const response = await app.post('/api/public/auth/sign-in/email', {
    data: { email: `nobody-${Date.now()}@example.com`, password: 'not-the-password' },
  })
  expect(response.status()).toBe(401)
  await app.dispose()
})
