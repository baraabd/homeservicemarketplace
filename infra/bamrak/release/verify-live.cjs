'use strict';

const { verifyHttps } = require('../../production/staging.cjs');

const origins = { apiOrigin: 'https://api.bamrak.com', webOrigin: 'https://bamrak.com' };
const sourceSha = process.argv[2];
if (!/^[a-f0-9]{40}$/.test(sourceSha ?? '')) {
  throw new Error('Provide the 40-character sourceSha from release.json');
}
verifyHttps(
  {
    ...origins,
    sourceSha,
    onboardingV2: true,
    stripeSandbox: false,
    webConfigFingerprint: '192c4244aaa38eb03c18dc0d2a0842e16200f0c6d7dcba797b61ad9589d51ebd',
  },
  origins,
)
  .then(() => console.log('PASS API and web revision, dependencies, CSP and CORS', sourceSha))
  .catch((error) => {
    console.error('Bamrak live verification failed', error.message);
    process.exitCode = 1;
  });
