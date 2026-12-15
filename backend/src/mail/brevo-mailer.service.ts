import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UnrecoverableError } from 'bullmq';
import type { OtpMail } from './mail.service';

/**
 * Brevo transactional email API with plain fetch (D-005). Runs in the worker only.
 * Throws so BullMQ retries; a 4xx other than 429 (bad address, bad key) is not worth retrying.
 */
@Injectable()
export class BrevoMailer {
  private readonly logger = new Logger('Brevo');

  constructor(private readonly config: ConfigService) {}

  async sendOtp(mail: OtpMail): Promise<void> {
    const subject =
      mail.purpose === 'verify'
        ? `${mail.code} is your OnlyYou code 💘`
        : `${mail.code} resets your OnlyYou password`;
    const intro =
      mail.purpose === 'verify'
        ? 'Welcome to OnlyYou! Enter this code to prove you really are a student:'
        : 'Someone (hopefully you) asked to reset your OnlyYou password. Your code:';
    const html = `
      <div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto">
        <h2 style="color:#e11d48">OnlyYou</h2>
        <p>Hi ${escapeHtml(mail.name)},</p>
        <p>${intro}</p>
        <p style="font-size:32px;font-weight:700;letter-spacing:8px">${mail.code}</p>
        <p>It works for ${mail.minutes} minutes. If you didn't ask for it, ignore this email.</p>
      </div>`;
    return this.send(mail.to, mail.name, subject, html);
  }

  private async send(to: string, name: string, subject: string, html: string): Promise<void> {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': this.config.getOrThrow<string>('BREVO_API_KEY'),
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: {
          email: this.config.getOrThrow<string>('BREVO_SENDER_EMAIL'),
          name: this.config.getOrThrow<string>('BREVO_SENDER_NAME'),
        },
        to: [{ email: to, name }],
        subject,
        htmlContent: html,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const why = `Brevo refused the email (${res.status}): ${(await res.text()).slice(0, 200)}`;
      this.logger.warn(why);
      if (res.status >= 400 && res.status < 500 && res.status !== 429) throw new UnrecoverableError(why);
      throw new Error(why);
    }
    this.logger.log(`email "${subject.replace(/^\d{6}/, '******')}" sent`);
  }
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
