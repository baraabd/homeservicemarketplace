export interface BrowserFaultManifest {
  schemaVersion: 1;
  source: { head: string; tree: string; workingSourceSha256: string };
  webOrigin: string;
  files: Array<{ path: string; sha256: string; bytes: number }>;
}
export interface BrowserFault {
  category: 'UNHANDLED_BROWSER_ERROR';
  actor: 'provider' | 'seeker' | 'outsider' | 'payer' | 'admin' | 'recorder';
  engine: 'chromium' | 'firefox' | 'webkit';
  errorName: string;
  nativeCode?: string;
  lifecyclePhase?: 'ACTIVE' | 'CLOSING_CONTEXT';
  reportedRequestKind?:
    | 'AUTH_SESSION'
    | 'AUTH_ME'
    | 'AUTH_CONFIG'
    | 'AUTH_REFRESH'
    | 'TECHNICAL_REPORT'
    | 'NOTIFICATIONS'
    | 'FINANCIAL_OPERATIONS'
    | 'HISTORY'
    | 'OTHER';
  assets?: Array<{ path: string; sha256: string; line: number; column: number }>;
}
export function readFaultManifest(
  filename: string,
  expectedSha256: string,
  webOrigin: string,
): BrowserFaultManifest;
export function captureBrowserFault(
  error: unknown,
  actor: string,
  engine: string,
  manifest: BrowserFaultManifest,
  lifecyclePhase?: BrowserFault['lifecyclePhase'],
): BrowserFault | null;
export function faultMarker(observations: BrowserFault[], manifest: BrowserFaultManifest): string;
