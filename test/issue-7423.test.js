'use strict'

const { test } = require('node:test')
const { PassThrough } = require('node:stream')
const Fastify = require('..')

function buildApp (fail) {
  const app = Fastify()
  app.addHook('preParsing', (request, reply, payload, done) => {
    const stream = new PassThrough()
    payload.once('data', (chunk) => {
      stream.write(chunk.subarray(0, 5))
      setImmediate(() => fail(stream))
    })
    done(null, stream)
  })
  app.post('/', (request) => ({ received: request.body }))
  return app
}

function inject (app) {
  return app.inject({
    method: 'POST',
    url: '/',
    headers: { 'content-type': 'text/plain' },
    payload: 'hello world'
  })
}

const failures = [
  {
    name: 'a non-error value',
    fail: (stream) => stream.destroy('storage offline'),
    message: 'storage offline'
  },
  {
    name: 'a frozen error',
    fail: (stream) => stream.destroy(Object.freeze(new Error('frozen'))),
    message: 'frozen'
  },
  {
    name: 'an error with a read-only statusCode',
    fail: (stream) => stream.destroy(Object.defineProperty(new Error('moved'), 'statusCode', { value: 302 })),
    message: 'moved'
  },
  {
    name: 'an error whose statusCode getter throws',
    fail: (stream) => stream.destroy(Object.defineProperty(new Error('getter'), 'statusCode', {
      get () { throw new Error('statusCode getter') }
    })),
    message: 'getter'
  },
  {
    name: 'a frozen value whose message getter throws',
    fail: (stream) => stream.destroy(Object.freeze(Object.defineProperty({}, 'message', {
      get () { throw new Error('message getter') }
    }))),
    message: 'preParsing stream error'
  }
]

for (const { name, fail, message } of failures) {
  test(`preParsing stream failing with ${name} answers the request`, async (t) => {
    const app = buildApp(fail)
    const res = await inject(app)
    const body = res.json()
    t.assert.strictEqual(res.statusCode, 400)
    t.assert.strictEqual(body.statusCode, 400)
    t.assert.strictEqual(body.message, message)
  })
}

test('preParsing stream failing with a status keeps it', async (t) => {
  const app = buildApp((stream) => stream.destroy(Object.assign(new Error('unavailable'), { statusCode: 503 })))
  const res = await inject(app)
  t.assert.strictEqual(res.statusCode, 503)
  t.assert.strictEqual(res.json().message, 'unavailable')
})

test('preParsing stream failing with undefined is an undefined error', async (t) => {
  const app = buildApp((stream) => stream.emit('error', undefined))
  const res = await inject(app)
  t.assert.strictEqual(res.statusCode, 500)
  t.assert.strictEqual(res.json().code, 'FST_ERR_SEND_UNDEFINED_ERR')
})

test('preParsing stream closing before the end fails the request', async (t) => {
  const app = buildApp((stream) => stream.destroy())
  const res = await inject(app)
  t.assert.strictEqual(res.statusCode, 400)
  t.assert.strictEqual(res.json().code, 'ERR_STREAM_PREMATURE_CLOSE')
})

test('preParsing stream ending normally still parses the body', async (t) => {
  const app = Fastify()
  app.addHook('preParsing', (request, reply, payload, done) => {
    done(null, payload)
  })
  app.post('/', (request) => ({ received: request.body }))
  const res = await inject(app)
  t.assert.strictEqual(res.statusCode, 200)
  t.assert.deepStrictEqual(res.json(), { received: 'hello world' })
})
