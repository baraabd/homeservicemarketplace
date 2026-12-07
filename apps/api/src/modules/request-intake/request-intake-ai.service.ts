import { Injectable } from '@nestjs/common';
import type {
  IntakeAiResult,
  IntakeAnswers,
  IntakeQuestion,
  IntakeSpecialty,
  IntakeWorkType,
} from '@homeservicemarketplace/contracts';

export interface RequestIntakeAiInput {
  description: string;
  specialty: IntakeSpecialty;
  workType: IntakeWorkType;
  answers: IntakeAnswers;
  questions: IntakeQuestion[];
  locale: 'ar' | 'en';
}

/** Sprint 2 provides the complete guided flow before the provider adapter. */
@Injectable()
export class RequestIntakeAiService {
  availability(): { available: boolean; result: IntakeAiResult } {
    return {
      available: false,
      result: {
        mode: 'guided',
        reason: 'not_configured',
        suggestions: [],
        questionId: null,
        questionText: null,
        message: {
          ar: 'يمكنك إكمال الطلب باستخدام الأسئلة الموجهة.',
          en: 'You can complete the request using the guided questions.',
        },
      },
    };
  }

  suggest(input: RequestIntakeAiInput): Promise<IntakeAiResult> {
    void input;
    return Promise.resolve(this.availability().result);
  }
}
