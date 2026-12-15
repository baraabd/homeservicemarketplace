import type { ComponentProps } from 'react';
import { awaitingIdentityProcessing, identityReviewStep } from '../identity-review-guidance';
import { IdentityReviewContent } from './IdentityReviewContent';
import { ReviewEvidenceCorrection } from './ReviewEvidenceCorrection';

/** Keep protected inspection and case decisions separate from provider-visible correction messages. */
export function ReviewIdentity(
  props: Omit<ComponentProps<typeof IdentityReviewContent>, 'nextStep'>,
) {
  const nextStep = identityReviewStep(props.review);
  return (
    <div className="ar-stack ar-identity">
      <IdentityReviewContent {...props} nextStep={nextStep} />
      {!awaitingIdentityProcessing(nextStep) && (
        <ReviewEvidenceCorrection
          key={`${props.review.provider.id}:${props.review.submission?.id}`}
          {...props}
          kind="identity"
        />
      )}
    </div>
  );
}
