import crypto from 'crypto';

export interface EkycVerifyInput {
  ownerId: string;
  fullName: string;
  idType: string;
  maskedIdLast4: string;
}

export interface EkycVerifyResult {
  provider: 'mock' | 'real';
  referenceId: string;
  status: 'approved' | 'under_review' | 'rejected';
  notes: string;
}

export interface EkycProvider {
  verify(input: EkycVerifyInput): Promise<EkycVerifyResult>;
}

class MockEkycProvider implements EkycProvider {
  async verify(input: EkycVerifyInput): Promise<EkycVerifyResult> {
    const refId = `MOCK-EKYC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    // Deterministic sandbox outcome: IDs ending in 0000 simulate rejection, 9999 simulate instant approve, others go to admin review
    if (input.maskedIdLast4 === '0000') {
      return {
        provider: 'mock',
        referenceId: refId,
        status: 'rejected',
        notes: 'Sandbox eKYC: Simulated mismatch (ending in 0000). Please resubmit valid details.',
      };
    }
    return {
      provider: 'mock',
      referenceId: refId,
      status: 'under_review',
      notes: `Sandbox eKYC submitted successfully (${input.idType} ending ${input.maskedIdLast4}). Queued for admin review. No raw ID numbers are stored.`,
    };
  }
}

export const ekycProvider: EkycProvider = new MockEkycProvider();
