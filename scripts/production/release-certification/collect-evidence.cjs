#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  SHA,
  hash,
  canonical,
  insist,
  checkedAbsolute,
  relative,
  ciPolicy,
  validateCandidate,
  cliArgs,
  printFailure,
} = require('./validate-candidate.cjs');
const { verifyFinalJoin } = require('./verify-final-join.cjs');

function writeExclusive(filename, bytes) {
  const fd = fs.openSync(
    filename,
    fs.constants.O_WRONLY |
      fs.constants.O_CREAT |
      fs.constants.O_EXCL |
      (fs.constants.O_NOFOLLOW || 0),
    0o600,
  );
  try {
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
/** Reserve the output directory exclusively. No existing destination is
 * overwritten or removed, including a failed earlier publication. A final
 * no-clobber hard link publishes the fully written inventory atomically.
 * Readers refuse INCOMPLETE while creation or a failed attempt is present.
 */
function publishFiles(output, files, kind) {
  const destination = path.resolve(output);
  checkedAbsolute(path.dirname(destination), 'directory');
  relative(path.basename(destination));
  insist(
    [
      'SIGNED_EVIDENCE_BUNDLE',
      'UNSIGNED_HISTORICAL_PR_OBSERVATION',
      'ROLLOUT_PREPARATION',
    ].includes(kind),
    'PUBLICATION_KIND_INVALID',
  );
  fs.mkdirSync(destination, { mode: 0o700 });
  writeExclusive(path.join(destination, 'INCOMPLETE'), Buffer.from('not accepted\n'));
  const inventory = [];
  for (const [name, bytes] of [...files.entries()].sort(([a], [b]) => a.localeCompare(b, 'en'))) {
    relative(name);
    insist(
      !['PUBLICATION.json', 'INCOMPLETE', 'PUBLICATION.pending'].includes(name) &&
        Buffer.isBuffer(bytes),
      'OUTPUT_NAME_INVALID',
    );
    let parent = destination;
    for (const segment of name.split('/').slice(0, -1)) {
      parent = path.join(parent, segment);
      if (!fs.existsSync(parent)) fs.mkdirSync(parent, { mode: 0o700 });
      checkedAbsolute(parent, 'directory');
    }
    writeExclusive(path.join(destination, ...name.split('/')), bytes);
    inventory.push({ path: name, sha256: hash(bytes), size: bytes.length });
  }
  const marker = Buffer.from(
    canonical({ schemaVersion: 1, kind, committedAt: new Date().toISOString(), files: inventory }),
  );
  const pending = path.join(destination, 'PUBLICATION.pending');
  writeExclusive(pending, marker);
  fs.linkSync(pending, path.join(destination, 'PUBLICATION.json'));
  fs.unlinkSync(pending);
  fs.unlinkSync(path.join(destination, 'INCOMPLETE'));
  return {
    kind,
    fileCount: inventory.length,
    inventorySha256: hash(marker),
    deploymentAuthorized: false,
  };
}
async function collectEvidence(options) {
  const output = path.resolve(options.output);
  const root = path.resolve(options.root);
  insist(
    output !== root && !output.startsWith(`${root}${path.sep}`),
    'OUTPUT_WITHIN_SOURCE_REFUSED',
  );
  const context = await validateCandidate(options);
  const assessment = await verifyFinalJoin(context);
  const files = new Map(context.files);
  files.set('assessment.json', Buffer.from(canonical(assessment)));
  return { ...publishFiles(options.output, files, 'SIGNED_EVIDENCE_BUNDLE'), assessment };
}
async function collectHistoricalPr({ prNumber, expectedHead, output, token, fetchImpl }) {
  insist(
    Number.isSafeInteger(prNumber) && prNumber > 0 && SHA.test(expectedHead),
    'GITHUB_INPUT_INVALID',
  );
  const policy = await ciPolicy();
  // The existing collector owns fixed GitHub origin, pagination, latest run
  // selection and final rechecks. No URL or command comes from a manifest.
  const snapshot = await policy.collectSnapshot(prNumber, token, fetchImpl);
  const problems = policy.acceptanceProblems(snapshot, {
    repository: policy.REPOSITORY,
    prNumber,
    headSha: expectedHead,
    baseSha: snapshot.pr?.base?.sha,
    now: Date.now(),
  });
  const observation = {
    status: 'UNSIGNED_HISTORICAL_PREMERGE_OBSERVATION',
    sourceSha: expectedHead,
    ciPolicySha256: policy.sha256,
    problemCount: problems.length,
    currentReleaseAcceptance: 'NOT_EVALUATED',
    deploymentAuthorized: false,
  };
  return {
    ...publishFiles(
      output,
      new Map([
        ['github-snapshot.json', Buffer.from(canonical(snapshot))],
        ['observation.json', Buffer.from(canonical(observation))],
      ]),
      'UNSIGNED_HISTORICAL_PR_OBSERVATION',
    ),
    observation,
  };
}
async function main(argv) {
  if (argv[0] === '--github-pr') {
    insist(
      argv.length === 6 &&
        /^[1-9][0-9]*$/u.test(argv[1]) &&
        argv[2] === '--expected-head' &&
        argv[4] === '--output',
      'CLI_ARGUMENTS_INVALID',
    );
    return collectHistoricalPr({
      prNumber: Number(argv[1]),
      expectedHead: argv[3],
      output: argv[5],
      token: process.env.GITHUB_TOKEN,
    });
  }
  return collectEvidence(cliArgs(argv, true));
}
if (require.main === module)
  main(process.argv.slice(2))
    .then((result) => console.log(JSON.stringify(result, null, 2)))
    .catch(printFailure);

module.exports = { publishFiles, collectEvidence, collectHistoricalPr, main };
