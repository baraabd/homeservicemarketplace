// Separate entry point: only the request wizard needs the full question bank.
// Browsers preview locally. The API always recomputes policy before publication.
export * from './intake-policy';
export { resolveIntakeQuestion } from './intake-templates';
export { EXTENDED_INTAKE_TEMPLATES } from './intake-specialty-extensions';
