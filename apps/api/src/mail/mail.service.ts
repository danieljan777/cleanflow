import { Inject, Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import nodemailer, { type Transporter } from "nodemailer";
import { APP_CONFIG, type AppConfig } from "../config/config.js";

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
}

/**
 * Wysyłka e-maili przez SMTP. Lokalnie trafiają do Mailpita (http://localhost:8025),
 * na produkcji do dostawcy z UE (konfiguracja SMTP_* – osobny krok wdrożenia).
 */
@Injectable()
export class MailService implements OnModuleDestroy {
  private readonly logger = new Logger(MailService.name);
  private readonly transport: Transporter;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.transport = nodemailer.createTransport({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      secure: config.SMTP_SECURE,
      // Na produkcji szyfrowanie obowiązkowe (STARTTLS albo TLS od początku).
      requireTLS: config.NODE_ENV === "production",
      auth:
        config.SMTP_USER && config.SMTP_PASSWORD
          ? { user: config.SMTP_USER, pass: config.SMTP_PASSWORD }
          : undefined,
      connectionTimeout: 10_000,
    });
  }

  async send(mail: OutgoingMail): Promise<void> {
    await this.transport.sendMail({ from: this.config.MAIL_FROM, ...mail });
  }

  /**
   * Wysyłka w tle: odpowiedź HTTP nie czeka na SMTP (stały czas odpowiedzi, brak zdradzania,
   * czy konto istnieje). Błąd trafia do logów – bez adresu odbiorcy (dane osobowe).
   * TODO(kolejki): przenieść do BullMQ z ponawianiem, gdy powstanie warstwa kolejek.
   */
  sendInBackground(mail: OutgoingMail, label: string): void {
    this.send(mail).catch((e: unknown) => {
      this.logger.error(`Nie wysłano e-maila (${label}): ${(e as Error).message}`);
    });
  }

  onModuleDestroy(): void {
    this.transport.close();
  }
}
