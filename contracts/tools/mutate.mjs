// Mutation check of the two contracts: does a named test notice when one line of src/ is wrong?
//
//   npm ci                                    (once, in contracts/)
//   node tools/mutate.mjs                     every mutation, 3 at a time
//   node tools/mutate.mjs --jobs 6            more at a time
//   node tools/mutate.mjs --only F05,F06      some of them
//   node tools/mutate.mjs -- --match-contract HostileWorldInvariantTest      only these tests
//
// What stands behind `--` goes to `forge test`. Without it the tests DeploymentTest and PinDeploymentTest are left out:
// they compare the init code with deployments/predicted.json, so they fail for every edit and would hide whether a test of
// the behaviour noticed. HostileWorldInvariantTest is left out because it is slow; the last line above runs it alone. The
// fork tests are left out too (SKIP_FORK=1), no network is needed.
//
// Nothing in this folder is changed. Each job works on a copy in the temporary folder of the system, which is deleted at
// the end. The table goes to the standard output, the progress to the standard error. Exit code 1 when a mutation that
// changes the behaviour was not noticed.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const F = 'InvoiceFactory.sol';
const V = 'InvoiceVault.sol';
const ID = 'abi.encode(block.chainid, address(this), t.token, t.payee, t.amount, t.expiry, t.refHash)';
const RECORD = '        _recordSettlement(t, id, vault, swept);\n';
const SWEEP = '        _sweep(id, vault, t.token, t.payee, swept);\n';
const RECOVERED = 'emit AssetRecovered(id, t.payee, asset, amount, vault);';
const RECOVER_SWEEP = '_sweep(id, vault, asset, t.payee, amount);';
const EMPTY = 'if (swept == 0) revert NothingToSettle();';
const SATURATE = 'if (total < swept) total = type(uint256).max;';
const CLONE = 'if (vault.code.length == 0) Clones.cloneDeterministic(vaultImplementation, id);';
const CALL = 'call(gas(), to, amount, 0, 0, 0, 0)';
const TRANSFER = 'IERC20(asset).safeTransfer(to, amount);';
const VALIDATED = '(bytes32 id, address vault) = _validate(t);\n';
const LATE = 'if (block.timestamp > t.expiry) revert InvalidTerms();\n';

// [number, file, what changes, text in src/ (occurs exactly once), text in its place, why no test can see it (E only)]
const MUTATIONS = [
  ['F01', F, 'settle sweeps to msg.sender', SWEEP, SWEEP.replace('t.payee', 'msg.sender')],
  ['F02', F, 'recover sends to msg.sender', RECOVER_SWEEP, RECOVER_SWEEP.replace('t.payee', 'msg.sender')],
  ['F03', F, 'NotRecoverable check removed', 'if (asset == t.token) revert NotRecoverable();', ''],
  ['F04', F, 'record written after the sweep', `${RECORD}\n${SWEEP}`, SWEEP + RECORD],
  ['F05', F, 'nonReentrant removed from recover', 'address asset) external nonReentrant', 'address asset) external'],
  ['F06', F, 'nonReentrant removed from settle', 'settle(Terms calldata t) external nonReentrant', 'settle(Terms calldata t) external'],
  ['F07', F, 'zero amount accepted', 't.amount == 0 || ', ''],
  ['F08', F, 'zero payee accepted', 't.payee == address(0) || ', ''],
  ['F09', F, 'the factory accepted as payee', 't.payee == address(this) || ', ''],
  ['F10', F, 'the implementation accepted as payee', 't.payee == vaultImplementation\n                || ', ''],
  ['F11', F, 'the token accepted as payee', '\n                || t.payee == t.token', ''],
  ['F12', F, 'previousSettledBlock taken from firstSettledBlock', 'previousSettledBlock = r.lastSettledBlock;', 'previousSettledBlock = r.firstSettledBlock;'],
  ['F13', F, 'previousSettledBlock is the current block', 'previousSettledBlock = r.lastSettledBlock;', 'previousSettledBlock = uint64(block.number);'],
  ['F14', F, 'settlements not counted', 'r.settlements += 1;', ''],
  ['F15', F, 'firstSettledBlock overwritten by every settle', 'if (r.settlements == 0) r.firstSettledBlock', 'r.firstSettledBlock'],
  ['F16', F, 'lastSettledBlock never written', 'r.lastSettledBlock = uint64(block.number);', ''],
  ['F17', F, 'total is the last amount, not the sum', 'total = r.totalPaid + swept;', 'total = swept;'],
  ['F18', F, 'total wraps instead of stopping at the maximum', SATURATE, ''],
  ['F19', F, 'Partial: < to <=', 'if (totalPaid < amount)', 'if (totalPaid <= amount)'],
  ['F20', F, 'Paid: == to >=', 'if (totalPaid == amount)', 'if (totalPaid >= amount)'],
  ['F21', F, 'NothingToSettle check removed from settle', EMPTY, ''],
  ['F22', F, 'NothingToSettle check removed from recover', 'if (amount == 0) revert NothingToSettle();', ''],
  ['F23', F, 'a short balance answer reverts', 'if (ok && data.length >= 32)', 'if (ok)'],
  ['F24', F, 'a failed balance call reverts', 'if (ok && data.length >= 32)', 'if (!ok) revert InvalidTerms();\n        if (data.length >= 32)'],
  ['F25', F, 'balance read with a plain IERC20 call', '(bool ok, bytes memory data) = asset.staticcall(abi.encodeCall(IERC20.balanceOf, (holder)));\n        if (ok && data.length >= 32) balance = abi.decode(data, (uint256));', 'balance = IERC20(asset).balanceOf(holder);'],
  ['F26', F, 'address(0) no longer read as native BNB', 'if (asset == address(0)) return holder.balance;', ''],
  ['F27', F, 'clone deployed at every sweep', CLONE, 'Clones.cloneDeterministic(vaultImplementation, id);'],
  ['F28', F, 'half of the recorded amount is moved', SWEEP, SWEEP.replace('swept)', 'swept / 2)')],
  ['F29', F, 'recover counts as a settlement', RECOVERED, `${RECOVERED} _records[id].settlements += 1;`],
  ['F30', F, 'recover adds to totalPaid', RECOVERED, `${RECOVERED} _records[id].totalPaid += amount;`],
  ['F31', F, 'id without the chain id', ID, ID.replace('block.chainid', 'uint256(0)')],
  ['F32', F, 'id without the factory', ID, ID.replace('address(this)', 'address(0)')],
  ['F33', F, 'id without the token', ID, ID.replace('t.token', 'address(0)')],
  ['F34', F, 'id without the payee', ID, ID.replace('t.payee', 'address(0)')],
  ['F35', F, 'id without the amount', ID, ID.replace('t.amount', 'uint256(0)')],
  ['F36', F, 'id without the expiry', ID, ID.replace('t.expiry', 'uint64(0)')],
  ['F37', F, 'id without the refHash', ID, ID.replace('t.refHash', 'bytes32(0)')],
  ['F38', F, 'event carries totalPaid as amountSwept', '            swept,\n            total,\n', '            total,\n            total,\n'],
  ['F39', V, 'transfer without SafeERC20', TRANSFER, 'require(IERC20(asset).transfer(to, amount));'],
  ['F40', F, 'only a balance answer of exactly 32 bytes counts', 'data.length >= 32', 'data.length == 32'],
  ['F41', F, 'terms validated after the balance is read', `${VALIDATED}        swept = _balanceOf(t.token, vault);\n        ${EMPTY}`, `(bytes32 id, address vault) = (invoiceId(t), vaultOf(t));\n        swept = _balanceOf(t.token, vault);\n        ${EMPTY}\n        _validate(t);`],

  ['F42', F, 'settle refuses after the expiry', `${VALIDATED}        swept`, `${VALIDATED}        ${LATE}        swept`],
  ['F43', F, 'recover refuses after the expiry', `${VALIDATED}        if (asset`, `${VALIDATED}        ${LATE}        if (asset`],
  ['F44', F, 'settle accepts BNB', 'settle(Terms calldata t) external nonReentrant', 'settle(Terms calldata t) external payable nonReentrant'],
  ['F45', F, 'recover accepts BNB', 'address asset) external nonReentrant', 'address asset) external payable nonReentrant'],
  ['F46', F, 'balanceOf gets 100,000 gas at most', 'asset.staticcall(', 'asset.staticcall{gas: 100000}('],
  ['F47', F, 'an overflow sets the total to the last amount', SATURATE, 'if (total < swept) total = swept;'],
  ['F48', F, 'AssetRecovered emitted after the transfer', `        ${RECOVERED}\n\n        ${RECOVER_SWEEP}`, `        ${RECOVER_SWEEP}\n        ${RECOVERED}`],
  ['F49', F, 'firstSettledBlock cut to 32 bits', 'r.firstSettledBlock = uint64(block.number);', 'r.firstSettledBlock = uint32(block.number);'],
  ['F50', F, 'settlements kept in 8 bits', 'r.settlements += 1;', 'r.settlements = uint8(r.settlements) + 1;'],
  ['F51', F, 'the payee may not settle', '|| t.payee == t.token', '|| t.payee == t.token || t.payee == msg.sender'],
  ['F52', F, 'the caller refused as payee, the factory accepted', 't.payee == address(this)', 't.payee == msg.sender'],
  ['F53', F, 'another address checked in place of the implementation', 't.payee == vaultImplementation\n', 't.payee == address(uint160(vaultImplementation) + 1)\n'],
  ['F54', F, 'an amount of 1 refused', 't.amount == 0 ||', 't.amount <= 1 ||'],
  ['F55', F, 'token and payee swapped in the id', ID, ID.replace('t.token, t.payee', 't.payee, t.token')],
  ['F56', F, 'id from packed fields', ID, ID.replace('abi.encode(', 'abi.encodePacked(')],
  ['F57', F, 'vaultOf derives the address for the caller', 'vaultImplementation, invoiceId(t), address(this)', 'vaultImplementation, invoiceId(t), msg.sender'],
  ['F58', F, 'settle derives the address for the caller', 'vaultImplementation, id, address(this)', 'vaultImplementation, id, msg.sender'],
  ['F59', F, 'settle moves at most the amount due', EMPTY, `if (swept > t.amount) swept = t.amount;\n        ${EMPTY}`],
  ['F60', F, 'settle refuses one base unit', EMPTY, 'if (swept <= 1) revert NothingToSettle();'],
  ['F61', F, 'recover refuses one base unit', 'if (amount == 0) revert NothingToSettle();', 'if (amount <= 1) revert NothingToSettle();'],
  ['F62', F, 'settle refuses less than the amount due', EMPTY, 'if (swept < t.amount) revert NothingToSettle();'],
  ['F63', F, 'settle moves one unit less', SWEEP, SWEEP.replace('swept)', 'swept - 1)')],
  ['F64', F, 'recover moves one unit less', RECOVER_SWEEP, RECOVER_SWEEP.replace('amount)', 'amount - 1)')],
  ['F65', F, 'own BNB can be recovered', 'if (asset == t.token)', 'if (asset == t.token && asset != address(0))'],
  ['F66', F, 'own token can be recovered before the clone exists', 'if (asset == t.token)', 'if (asset == t.token && vault.code.length != 0)'],
  ['F67', F, 'AssetRecovered names the token of the invoice', RECOVERED, RECOVERED.replace('asset,', 't.token,')],
  ['F68', F, 'AssetRecovered names the caller', RECOVERED, RECOVERED.replace('t.payee', 'msg.sender')],
  ['F69', F, 'AssetRecovered names the factory as the address', RECOVERED, RECOVERED.replace('vault)', 'address(this))')],
  ['F70', F, 'AssetRecovered not emitted', RECOVERED, ''],
  ['F71', F, 'first settle sets the total to the maximum', SATURATE, SATURATE.replace('<', '<=')],
  ['F72', F, 'an overflow reverts', SATURATE, 'if (total < swept) revert NothingToSettle();'],
  ['F73', F, 'an overflow sets the total to the maximum of 128 bits', SATURATE, SATURATE.replace('uint256', 'uint128')],
  ['F74', F, 'firstSettledBlock rewritten by the second settle', 'if (r.settlements == 0)', 'if (r.settlements <= 1)'],
  ['F75', F, 'firstSettledBlock is a time', 'r.firstSettledBlock = uint64(block.number);', 'r.firstSettledBlock = uint64(block.timestamp);'],
  ['F76', F, 'lastSettledBlock is a time', 'r.lastSettledBlock = uint64(block.number);', 'r.lastSettledBlock = uint64(block.timestamp);'],
  ['F77', F, 'lastSettledBlock cut to 32 bits', 'r.lastSettledBlock = uint64(block.number);', 'r.lastSettledBlock = uint32(block.number);'],
  ['F78', F, 'every settle counts twice', 'r.settlements += 1;', 'r.settlements += 2;'],
  ['F79', F, 'status of the event from the last amount only', '_status(total, t.amount),', '_status(swept, t.amount),'],
  ['F80', F, 'amountSwept and totalPaid swapped in the event', '            swept,\n            total,\n', '            total,\n            swept,\n'],
  ['F81', F, 'amountDue of the event is the amount moved', '            t.amount,\n            swept,', '            swept,\n            swept,'],
  ['F82', F, 'expiry of the event is the current time', '            t.expiry,\n', '            uint64(block.timestamp),\n'],
  ['F83', F, 'refHash of the event is the id', '            t.refHash,\n', '            id,\n'],
  ['F84', F, 'address of the event is the implementation', '            vault,\n            previousSettledBlock', '            vaultImplementation,\n            previousSettledBlock'],
  ['F85', F, 'no clone for BNB', CLONE, CLONE.replace('== 0', '== 0 && asset != address(0)')],
  ['F86', F, 'clone deployed at every sweep of BNB', CLONE, CLONE.replace('== 0', '== 0 || asset == address(0)')],
  ['F87', F, 'BNB of the factory read', 'return holder.balance;', 'return address(this).balance;'],
  ['F88', F, 'tokens of the factory read', '(IERC20.balanceOf, (holder))', '(IERC20.balanceOf, (address(this)))'],
  ['F89', F, 'a balance answer counts when the call worked or when it is long enough', 'if (ok && data', 'if (ok || data'],
  ['F90', F, 'the data of a failed balance call counts', 'if (ok && data', 'if (data'],
  ['F91', F, 'a balance answer of exactly 32 bytes refused', 'data.length >= 32', 'data.length > 32'],
  ['F92', F, 'a balance answer of 31 bytes accepted', 'data.length >= 32', 'data.length >= 31'],
  ['F93', F, 'status None never returned', 'if (totalPaid == 0) return Status.None;', ''],
  ['F94', F, 'one unit missing is no longer Partial', 'if (totalPaid < amount) return', 'if (totalPaid < amount - 1) return'],
  ['F95', F, 'statusOf returns no status', 'status = _status(totalPaid, t.amount);', ''],
  ['F96', F, 'pending is the balance of the payee', 'pending = _balanceOf(t.token, vaultOf(t));', 'pending = _balanceOf(t.token, t.payee);'],
  ['F97', F, 'status counts what is not settled yet', 'status = _status(totalPaid, t.amount);', 'status = _status(totalPaid + _balanceOf(t.token, vaultOf(t)), t.amount);'],
  ['F98', F, 'first and last block swapped in the view', 'r.firstSettledBlock, r.lastSettledBlock, r.settlements)', 'r.lastSettledBlock, r.firstSettledBlock, r.settlements)'],
  ['F99', F, 'contracts may not settle', EMPTY, `if (msg.sender != tx.origin) revert NothingToSettle();\n        ${EMPTY}`],
  ['F100', F, 'token of InvoiceSettled not indexed', 'address indexed token,', 'address token,'],
  ['F101', F, 'settle moves the money and records nothing', RECORD, ''],

  ['V01', V, 'anybody may call sweep', 'if (msg.sender != factory) revert OnlyFactory();', ''],
  ['V02', V, 'sweep sends all BNB, not the amount', CALL, CALL.replace('amount', 'selfbalance()')],
  ['V03', V, 'sweep sends all tokens, not the amount', TRANSFER, TRANSFER.replace('amount', 'IERC20(asset).balanceOf(address(this))')],
  ['V04', V, 'a failed BNB transfer ignored', 'if (!ok) revert NativeTransferFailed();', ''],
  ['V05', V, 'the implementation accepts BNB', 'if (address(this) == _implementation) revert NotAnInvoiceAddress();', ''],
  ['V06', V, 'clones refuse BNB, the implementation accepts it', 'if (address(this) == _implementation)', 'if (address(this) != _implementation)'],
  ['V07', V, 'BNB sent to the caller', CALL, CALL.replace('to,', 'caller(),')],
  ['V08', V, 'only 2300 gas for the payee', CALL, CALL.replace('gas()', '2300')],
  ['V09', V, 'sweep accepts BNB', 'uint256 amount) external {', 'uint256 amount) external payable {'],
  ['V10', V, 'the recipient may call sweep', 'if (msg.sender != factory)', 'if (msg.sender != factory && msg.sender != to)'],
  ['V11', V, 'anybody may sweep the implementation', 'if (msg.sender != factory)', 'if (msg.sender != factory && address(this) != _implementation)'],
  ['V12', V, 'only 100,000 gas for the payee', CALL, CALL.replace('gas()', '100000')],
  ['V13', V, 'a failed token transfer ignored', TRANSFER, TRANSFER.replace('safe', 'trySafe')],
  ['V14', V, 'approve in place of a transfer', TRANSFER, TRANSFER.replace('safeTransfer', 'forceApprove')],
  ['V15', V, 'delegatecall to the payee', CALL, 'delegatecall(gas(), to, 0, 0, 0, 0)'],

  // These compile to other code but behave the same in every state the contracts can reach.
  ['E01', F, 'chain id cut to 64 bits in the id', ID, ID.replace('block.chainid', 'uint64(block.chainid)'), 'no chain has an id above 64 bits'],
  ['E02', F, 'first settle told by the block, not by the counter', 'if (r.settlements == 0)', 'if (r.firstSettledBlock == 0)', 'differs only for a settle in block 0'],
  ['E03', F, 'counter without overflow check', 'r.settlements += 1;', 'unchecked { r.settlements += 1; }', 'needs 2^64 settles of one invoice'],
  ['E04', F, 'clone deployed when there are fewer than 45 bytes of code', 'vault.code.length == 0', 'vault.code.length < 45', 'only the clone, which has 45 bytes, can stand at the address (without a collision of addresses)'],
];

const argv = process.argv.slice(2);
const cut = argv.indexOf('--');
const own = cut < 0 ? argv : argv.slice(0, cut);
const forgeArgs = cut < 0 ? ['--no-match-contract', 'DeploymentTest|HostileWorld'] : argv.slice(cut + 1);
const option = (name) => (own.includes(name) ? own[own.indexOf(name) + 1] : undefined);
const only = option('--only')?.split(',');
const jobs = Number(option('--jobs') ?? 3);

const contracts = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = Object.fromEntries([F, V].map((f) => [f, fs.readFileSync(path.join(contracts, 'src', f), 'utf8').replaceAll('\r\n', '\n')]));
const wanted = MUTATIONS.filter(([id]) => !only || only.includes(id));
if (wanted.length === 0) throw new Error('no mutation has one of these numbers');
for (const [id, file, , from, to] of wanted) {
  const found = source[file].split(from).length - 1;
  if (found !== 1 || from === to) throw new Error(`${id}: its text occurs ${found} times in ${file}; the list has to follow the source`);
}

/** Runs the tests in `dir`. A fixed seed, so that the table is the same at every run. */
function test(dir) {
  return new Promise((resolve, reject) => {
    const child = spawn('forge', ['test', '--json', '--fuzz-seed', '1', ...forgeArgs], { cwd: dir, env: { ...process.env, SKIP_FORK: '1' } });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', () => {
      const json = out.split('\n').find((line) => line.startsWith('{'));
      const text = (err + out).trim();
      if (!json && !text.includes('Compiler run failed')) return reject(new Error(`forge test gave no result: ${text}`));
      if (!json) return resolve({ compiled: false, text });
      const results = Object.values(JSON.parse(json)).flatMap((suite) => Object.entries(suite.test_results));
      const names = (status) => results.filter(([, r]) => r.status === status).map(([name]) => name.replace(/\(.*/, ''));
      resolve({ compiled: true, passed: names('Success').length, failed: names('Failure') });
    });
  });
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mutate-'));
const rows = [];
try {
  const copies = Array.from({ length: Math.min(jobs, wanted.length) }, (_, i) => path.join(root, String(i)));
  for (const dir of copies) {
    for (const part of ['src', 'test', 'script', 'lib', 'node_modules', 'deployments', 'test-vectors', 'foundry.toml']) {
      fs.cpSync(path.join(contracts, part), path.join(dir, part), { recursive: true });
    }
  }
  const baseline = await test(copies[0]);
  if (!baseline.compiled || baseline.failed.length > 0 || baseline.passed === 0) {
    throw new Error(`the tests must pass on the unchanged contracts first: ${baseline.text ?? `${baseline.passed} passed, failed: ${baseline.failed}`}`);
  }
  console.error(`unchanged contracts: ${baseline.passed} tests passed`);

  const queue = [...wanted];
  await Promise.all(copies.map(async (dir) => {
    for (let m = queue.shift(); m; m = queue.shift()) {
      const [id, file, what, from, to, same] = m;
      for (const f of [F, V]) fs.writeFileSync(path.join(dir, 'src', f), f === file ? source[f].replace(from, () => to) : source[f]);
      const r = await test(dir);
      const result = !r.compiled ? 'DOES NOT COMPILE' : r.failed.length > 0 ? 'caught' : same ? 'same behaviour' : 'NOT CAUGHT';
      const note = r.failed?.length ? `${r.failed.length}: ${r.failed.slice(0, 3).join(', ')}` : (same ?? '');
      rows.push({ id, what, result, note });
      console.error(`${rows.length}/${wanted.length} ${id} ${result}`);
    }
  }));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

const order = wanted.map(([id]) => id);
rows.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
console.log('| # | Mutation | Result | Failing tests: how many, and up to three of them |\n|---|---|---|---|');
for (const r of rows) console.log(`| ${r.id} | ${r.what} | ${r.result} | ${r.note} |`);
const count = (result) => rows.filter((r) => r.result === result).length;
const missed = rows.length - count('caught') - count('same behaviour');
console.log(`\n${rows.length} mutations: ${count('caught')} caught, ${count('same behaviour')} with the same behaviour, ${missed} not caught or not compiled.`);
process.exitCode = missed > 0 ? 1 : 0;
