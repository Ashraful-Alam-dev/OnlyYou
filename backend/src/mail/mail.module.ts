import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type OtpMail = { to: string; name: string; code: string; purpose: 'verify' | 'reset'; minutes: number };

/**
 * Brevo transactional email API with plain fetch (D-005). In C2 the api calls it directly,
 * right after the database commit (D-023); C3 moves the call into the worker's `mail` queue.
 * Tests replace this provider, so they never send real email.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger('Mail');

  constructor(private readonly config: ConfigService) {}

  /** true when Brevo accepted the email. Never throws: the user can always press "Resend". */
  async sendOtp(mail: OtpMail): Promise<boolean> {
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

  private async send(to: string, name: string, subject: string, html: string): Promise<boolean> {
    try {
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
        this.logger.warn(`Brevo refused the email (${res.status}): ${await res.text()}`);
        return false;
      }
      this.logger.log(`email "${subject.replace(/^\d{6}/, '******')}" sent`);
      return true;
    } catch (err) {
      this.logger.warn(`Brevo unreachable: ${(err as Error).message}`);
      return false;
    }
  }
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

@Global()
@Module({ providers: [MailService], exports: [MailService] })
export class MailModule {}
