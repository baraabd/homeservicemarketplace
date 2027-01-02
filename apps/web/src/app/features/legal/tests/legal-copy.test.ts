import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import {
  CURRENT_LEGAL_DOCUMENTS,
  isApprovedLegalDocument,
  PUBLIC_INFO_PATHS,
} from '@homeservicemarketplace/contracts';

import {
  ACCEPTED_DOCUMENTS,
  LEGAL_CHROME,
  LEGAL_COPY_VERSIONS,
  LEGAL_PAGE_IDS,
  LEGAL_PAGES,
  legalPath,
} from '../copy/legal-documents.copy';

// K02 — Arabic/English parity and registry agreement for the public pages.
describe('K02 legal copy', () => {
  // Append an entry for a new version. Old fingerprints identify exactly what was shown.
  const fingerprints: Record<string, { ar: string; en: string }> = {
    'ksa-terms-2026-11-03.draft-1': {
      ar: '634b5a9c4ca0fe3ae0ed275e36f45c7c46f845cf6da42bfa52efee84c4a41760',
      en: 'cfbd6be659625f9a19e91f0fcf0196ab2943acd74b4620049205e55d51baaf04',
    },
    'ksa-privacy-2026-11-03.draft-1': {
      ar: '91b6710ed21ffbb4f199bfdf910d3efac3575b8527ed0698021943f441d09a08',
      en: 'c09ba2a45f642546720dd0c607f46168dfd2d56d4fabfd0037ed00acee5f788b',
    },
    'ksa-terms-2026-11-29.v1': {
      ar: '634b5a9c4ca0fe3ae0ed275e36f45c7c46f845cf6da42bfa52efee84c4a41760',
      en: 'cfbd6be659625f9a19e91f0fcf0196ab2943acd74b4620049205e55d51baaf04',
    },
    'ksa-privacy-2026-11-29.v1': {
      ar: '91b6710ed21ffbb4f199bfdf910d3efac3575b8527ed0698021943f441d09a08',
      en: 'c09ba2a45f642546720dd0c607f46168dfd2d56d4fabfd0037ed00acee5f788b',
    },
    'ksa-terms-2027-01-01.v1': {
      ar: '65b3c44c1fed3a7c5c60c46388811a2f858cc7da2801f357a75a24c45fece7ce',
      en: '1298e3e38cfb9d53603828626d4321de00c351a58811cf14cc2ab1d14ff1203f',
    },
    'ksa-privacy-2027-01-01.v1': {
      ar: '235b40bce5e04ea32a19323c25eccaa3075c7698422e1a493e0f34d10d78f760',
      en: '770907b09fefaa93ad0c5dc6e143e1ca9a61eb11030a62818890804e44b33201',
    },
    'sy-terms-2027-01-02.v1': {
      ar: 'c3deab736245813b128a5e724f11db7d231dd09739bda7ec0ea9d40321a8cf78',
      en: '78d66f85bc02251c957086cf8d2d522739a9e676d306a9de68a5f5e6c396e269',
    },
  };
  // Each owner decision covers only the corresponding text and version.
  // Keep the earlier fingerprints and approval references for the record.
  const asPresentedApprovals: Partial<Record<string, string>> = {
    'ksa-terms-2026-11-29.v1': 'HSM-LEGAL-OWNER-2026-11-29-01',
    'ksa-privacy-2026-11-29.v1': 'HSM-LEGAL-OWNER-2026-11-29-01',
    'ksa-terms-2027-01-01.v1': 'HSM-LEGAL-OWNER-2027-01-01-01',
    'ksa-privacy-2027-01-01.v1': 'HSM-LEGAL-OWNER-2027-01-01-01',
    'sy-terms-2027-01-02.v1': 'HSM-LEGAL-OWNER-2027-01-02-01',
  };
  it.each(['terms', 'privacy'] as const)(
    'binds both translations to the published %s version',
    (id) => {
      for (const locale of ['en', 'ar'] as const) {
        const digest = createHash('sha256')
          .update(JSON.stringify(LEGAL_PAGES[id][locale]))
          .digest('hex');
        expect(digest).toBe(fingerprints[LEGAL_COPY_VERSIONS[id]]?.[locale]);
      }
    },
  );

  it('has the same structure in Arabic and English for every page', () => {
    for (const id of LEGAL_PAGE_IDS) {
      const en = LEGAL_PAGES[id].en;
      const ar = LEGAL_PAGES[id].ar;
      expect(ar.sections.length).toBe(en.sections.length);
      ar.sections.forEach((section, i) => {
        expect(section.paragraphs.length).toBe(en.sections[i]!.paragraphs.length);
        expect(section.heading.trim()).not.toBe('');
      });
      // Arabic copy is actually Arabic.
      expect(ar.title).toMatch(/[؀-ۿ]/);
    }
    expect(Object.keys(LEGAL_CHROME.ar).sort()).toEqual(Object.keys(LEGAL_CHROME.en).sort());
  });

  it('routes match the server registry paths', () => {
    expect(legalPath('terms')).toBe(CURRENT_LEGAL_DOCUMENTS.TERMS_OF_SERVICE.path);
    expect(legalPath('privacy')).toBe(CURRENT_LEGAL_DOCUMENTS.PRIVACY_NOTICE.path);
    expect(legalPath('operator')).toBe(PUBLIC_INFO_PATHS.operator);
    expect(legalPath('contact')).toBe(PUBLIC_INFO_PATHS.contact);
    expect(legalPath('subscriptions')).toBe(PUBLIC_INFO_PATHS.subscriptions);
  });

  it('binds both displayed translations to the registry and checks release metadata', () => {
    for (const id of ['terms', 'privacy'] as const) {
      const doc = CURRENT_LEGAL_DOCUMENTS[ACCEPTED_DOCUMENTS[id]];
      expect(LEGAL_COPY_VERSIONS[id]).toBe(doc.version);
      if (doc.status === 'APPROVED') {
        expect(isApprovedLegalDocument(doc)).toBe(true);
        const asPresentedApproval = asPresentedApprovals[doc.version];
        if (asPresentedApproval) {
          expect(doc.approvalReference).toBe(asPresentedApproval);
        } else {
          expect(JSON.stringify(LEGAL_PAGES[id])).not.toMatch(
            /Pending owner approval|قيد اعتماد المشغّل/,
          );
        }
      } else {
        expect(doc.approvalReference).toBeNull();
        expect(isApprovedLegalDocument(doc)).toBe(false);
      }
    }
  });

  it('requires a new release ID and a nonempty reference for each approval', () => {
    const fixture = {
      ...CURRENT_LEGAL_DOCUMENTS.TERMS_OF_SERVICE,
      status: 'APPROVED' as const,
      version: 'fixture-terms-v1',
      approvalReference: 'TEST-ONLY',
    };
    expect(isApprovedLegalDocument(fixture)).toBe(true);
    expect(isApprovedLegalDocument({ ...fixture, approvalReference: ' ' })).toBe(false);
    expect(isApprovedLegalDocument({ ...fixture, approvalReference: null })).toBe(false);
    expect(isApprovedLegalDocument({ ...fixture, version: 'fixture.draft-1' })).toBe(false);
    expect(isApprovedLegalDocument({ ...fixture, status: 'DRAFT' })).toBe(false);
  });

  it('names Syria and the Syrian pound in both translations and preserves the booking policy', () => {
    const terms = JSON.stringify(LEGAL_PAGES.terms.en);
    expect(terms).toMatch(/does not collect, hold or pay out the price of a booking/);
    expect(LEGAL_PAGES.terms.en.summary).toContain('in Syria.');
    expect(LEGAL_PAGES.terms.ar.summary).toContain('في سوريا.');
    expect(terms).toContain('Syrian pounds (SYP)');
    expect(JSON.stringify(LEGAL_PAGES.terms.ar)).toContain('بالليرة السورية');
    expect(JSON.stringify(LEGAL_PAGES.terms)).not.toMatch(/Saudi|السعودي|SAR|USD|دولار/);
    // Phone numbers are not claimed to be SMS-verified.
    expect(terms).toMatch(/not verified by text message/);
  });
});
