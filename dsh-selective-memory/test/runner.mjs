export const tests = []
export function test(id, fn) { tests.push({ id, fn }) }
export async function run(label = 'acceptance') {
  let pass = 0, fail = 0
  const failed = []
  for (const t of tests) {
    try { await t.fn(); pass += 1; console.log('PASS ' + t.id) }
    catch (error) { fail += 1; failed.push(t.id); console.log('FAIL ' + t.id + ' — ' + (error?.message || error)); if (process.env.DEBUG_TESTS) console.log(error?.stack || error) }
  }
  console.log(`\n[${label}] ${pass} passed, ${fail} failed, ${tests.length} total`)
  if (failed.length) {
    console.log('failed: ' + failed.join(', '))
    process.exitCode = 1
  }
  return { pass, fail, failed }
}
