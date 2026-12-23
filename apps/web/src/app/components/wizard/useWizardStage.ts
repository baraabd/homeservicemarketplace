import { useReducer } from 'react';

export const stageLabels = {
  details: 'wizardDetails',
  media: 'wizardPhotos',
  location: 'locationAndTime',
} as const;
export type WizardStage = keyof typeof stageLabels | 'success';

const order = [...Object.keys(stageLabels), 'success'];
type Position = { step: WizardStage; backward: boolean };

function navigate(current: Position, step: WizardStage): Position {
  if (current.step === step) return current;
  return { step, backward: order.indexOf(step) < order.indexOf(current.step) };
}

export function useWizardStage() {
  const [{ step, backward }, setStep] = useReducer(navigate, { step: 'details', backward: false });
  // Logical start/end reverses in RTL. Only incoming content moves, keeping
  // the header and primary action steady and avoiding duplicate form controls.
  const slide = backward ? 'motion-safe:slide-in-from-start-4' : 'motion-safe:slide-in-from-end-4';
  const stageClass = `min-h-0 flex-1 overflow-y-auto overscroll-contain motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200 ${slide}`;
  return { step, setStep, stageClass };
}
