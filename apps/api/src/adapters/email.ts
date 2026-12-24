import { config } from '../config.js';
import { logger } from '../utils/logger.js';

export interface EmailSendResult {
  provider: 'mock' | 'real';
  delivered: boolean;
  sandbox_note?: string;
  dev_link?: string;
}

export interface EmailAdapter {
  send(to: string, subject: string, body: string, devLink?: string): Promise<EmailSendResult>;
}

class MockEmailAdapter implements EmailAdapter {
  async send(to: string, subject: string, body: string, devLink?: string): Promise<EmailSendResult> {
    logger.info({ provider: 'mock', to, subject, body, devLink }, '[SANDBOX EMAIL] dispatched via MockEmailAdapter');
    return {
      provider: 'mock',
      delivered: true,
      sandbox_note: config.sandboxAdaptersEnabled
        ? 'Sandbox email mode: no real email sent. Verification/reset link shown for local testing only.'
        : 'Email delivery provider is not configured.',
      ...(config.sandboxAdaptersEnabled && devLink ? { dev_link: devLink } : {}),
    };
  }
}

export const emailAdapter: EmailAdapter = new MockEmailAdapter();
