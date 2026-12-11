/**
 * Tests for the Safe API key. `fetch` is stubbed and the key is fake.
 *
 * Two things are asserted throughout: the Authorization header is sent to the
 * Safe API when a key is set, and the key never appears in an error message.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { SafeApiClient, SafeApiError, hasSafeApiKey, setSafeApiKey } from './safe-client.js'

const FAKE_KEY = 'fake-test-key-0123456789abcdef'
const SAFE = '0x5afE5aFe5aFE5afE5afe5aFE5AFE5afE5AFe5AfE'

type Answer = { status: number; body?: string; json?: unknown }

function stubFetch(answers: Answer[]) {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      const answer = answers.shift()
      if (!answer) throw new Error('unexpected request')
      return {
        ok: answer.status >= 200 && answer.status < 300,
        status: answer.status,
        statusText: '',
        json: async () => answer.json,
        text: async () => answer.body ?? (answer.json === undefined ? '' : JSON.stringify(answer.json)),
      }
    })
  )
  return calls
}

function authorization(init: RequestInit | undefined): string | null {
  return new Headers(init?.headers).get('Authorization')
}

afterEach(() => {
  setSafeApiKey(null)
  vi.unstubAllGlobals()
})

const INFO = { address: SAFE, nonce: 1, threshold: 2, owners: [], masterCopy: SAFE, modules: [], fallbackHandler: SAFE, guard: SAFE, version: '1.3.0' }

describe('Safe API key', () => {
  it('sends no Authorization header without a key', async () => {
    const calls = stubFetch([{ status: 200, json: INFO }])
    await new SafeApiClient('ethereum').fetchSafeInfo(SAFE)
    expect(authorization(calls[0]!.init)).toBeNull()
    expect(hasSafeApiKey()).toBe(false)
  })

  it('sends Authorization: Bearer <key> to the Transaction, Queue and Decoder Services, never in the URL', async () => {
    setSafeApiKey(`  ${FAKE_KEY}  `)
    const calls = stubFetch([
      { status: 200, json: INFO },
      { status: 404, json: { detail: 'MultisigTransaction not found.' } },
      { status: 200, json: { method: 'transfer', parameters: [] } },
    ])
    const client = new SafeApiClient('ethereum')
    await client.fetchSafeInfo(SAFE)
    expect(await client.fetchTransactionByHash(`0x${'11'.repeat(32)}`)).toBeNull()
    await client.decodeData('0xa9059cbb', SAFE)
    expect(calls.map(call => new URL(call.url).pathname.split('/')[1])).toEqual(['tx-service', 'queue', 'decoder'])
    for (const call of calls) {
      expect(authorization(call.init)).toBe(`Bearer ${FAKE_KEY}`)
      expect(call.url).not.toContain(FAKE_KEY)
    }
    expect(new Headers(calls[2]!.init?.headers).get('content-type')).toBe('application/json')
  })


  it('rejects a key with a line break, keeps the previous key, and does not quote the key', async () => {
    setSafeApiKey(FAKE_KEY)
    const broken = `${FAKE_KEY}\nX-Injected: 1`
    let error: unknown
    try {
      setSafeApiKey(broken)
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(SafeApiError)
    expect((error as Error).message).toContain('not visible ASCII')
    expect((error as Error).message).not.toContain(FAKE_KEY)
    expect(String((error as Error).stack)).not.toContain(FAKE_KEY)
    // The previous key still applies.
    const calls = stubFetch([{ status: 200, json: INFO }])
    await new SafeApiClient('ethereum').fetchSafeInfo(SAFE)
    expect(authorization(calls[0]!.init)).toBe(`Bearer ${FAKE_KEY}`)
  })

  it.each(['a b', 'tab\tkey', 'caf\u00e9'])('rejects a key with a character outside visible ASCII: %j', key => {
    expect(() => setSafeApiKey(key)).toThrow(SafeApiError)
  })

  it('clears the key with an empty value', () => {
    setSafeApiKey(FAKE_KEY)
    setSafeApiKey('')
    expect(hasSafeApiKey()).toBe(false)
  })

  it.each([401, 403])('says the key was rejected on %i, without the key', async status => {
    setSafeApiKey(FAKE_KEY)
    stubFetch([{ status, body: `{"detail":"bad key ${FAKE_KEY}"}`, json: { detail: `bad key ${FAKE_KEY}` } }])
    const error = await new SafeApiClient('ethereum').fetchSafeInfo(SAFE).catch(e => e)
    expect(error).toBeInstanceOf(SafeApiError)
    expect(error.message).toContain('rejected the API key')
    expect(error.message).not.toContain(FAKE_KEY)
    expect(String(error.stack)).not.toContain(FAKE_KEY)
  })

  it('says a key is required on 401 without a key', async () => {
    stubFetch([{ status: 401 }])
    const error = await new SafeApiClient('ethereum').fetchSafeInfo(SAFE).catch(e => e)
    expect(error.message).toContain('requires an API key')
  })

  it('does not retry an exhausted keyless quota, and says a key fixes it', async () => {
    const calls = stubFetch([{ status: 429, body: '{"error_msg":"Monthly quota exceeded"}' }])
    const error = await new SafeApiClient('ethereum').fetchSafeInfo(SAFE).catch(e => e)
    expect(calls).toHaveLength(1)
    expect(error.message).toContain('quota for requests without an API key is used up')
    expect(error.message).toContain('SAFE_API_KEY')
  })

  it('reports the exhausted quota from the data decoder without the key', async () => {
    setSafeApiKey(FAKE_KEY)
    const calls = stubFetch([{ status: 429, body: '{"error_msg":"Monthly quota exceeded"}' }])
    const result = await new SafeApiClient('ethereum').decodeData('0xa9059cbb', SAFE)
    expect(calls).toHaveLength(1)
    expect(result.status).toBe('failed')
    expect(JSON.stringify(result)).not.toContain(FAKE_KEY)
  })

  it('does not put the key in an error from a network failure', async () => {
    setSafeApiKey(FAKE_KEY)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
    const error = await new SafeApiClient('ethereum').fetchSafeInfo(SAFE).catch(e => e)
    expect(error.message).not.toContain(FAKE_KEY)
  })
})
