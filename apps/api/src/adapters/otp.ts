import { config } from '../config.js';
import { logger } from '../utils/logger.js';

export interface OtpSendResult {
  provider: 'mock' | 'real';
  delivered: boolean;
  sandbox_note?: string;
}

export interface OtpProvider {
  send(mobile: string, message: string, devOtp?: string): Promise<OtpSendResult>;
}

class MockOtpProvider implements OtpProvider {
  async send(mobile: string, message: string, devOtp?: string): Promise<OtpSendResult> {
    logger.info({ provider: 'mock', mobile, message }, '[SANDBOX SMS] OTP dispatched via MockOtpProvider');
    return {
      provider: 'mock',
      delivered: true,
      sandbox_note: config.env === 'development' && devOtp
        ? `Sandbox SMS Mode: Use OTP ${devOtp}`
        : 'Sandbox SMS Mode active (no real SMS sent)',
    };
  }
}

export const otpProvider: OtpProvider = new MockOtpProvider();
