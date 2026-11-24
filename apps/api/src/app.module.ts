import { type DynamicModule, Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AuthController } from "./auth/auth.controller.js";
import { AuthGuard } from "./auth/auth.guard.js";
import { AuthService } from "./auth/auth.service.js";
import { MfaChallengeStore } from "./auth/mfa.challenge.js";
import { MfaController } from "./auth/mfa.controller.js";
import { MfaCrypto } from "./auth/mfa.crypto.js";
import { MfaService } from "./auth/mfa.service.js";
import { OriginGuard } from "./auth/origin.guard.js";
import { PasswordService } from "./auth/password.service.js";
import { RateLimiter } from "./auth/rate-limiter.js";
import { RolesGuard } from "./auth/roles.guard.js";
import { SessionStore } from "./auth/session.store.js";
import { ClientsController } from "./clients/clients.controller.js";
import { ClientsService } from "./clients/clients.service.js";
import { APP_CONFIG, type AppConfig } from "./config/config.js";
import { DashboardController } from "./dashboard/dashboard.controller.js";
import { DashboardService } from "./dashboard/dashboard.service.js";
import { EmployeesController } from "./employees/employees.controller.js";
import { EmployeesService } from "./employees/employees.service.js";
import { FeaturesController } from "./features/features.controller.js";
import { HealthController } from "./health/health.controller.js";
import { DatabaseService } from "./infra/database.service.js";
import { DisabledGeocoder, GEOCODER, type Geocoder } from "./geocoding/geocoder.js";
import { GeocodingController } from "./geocoding/geocoding.controller.js";
import { GeocodingService } from "./geocoding/geocoding.service.js";
import { GugikUugGeocoder } from "./geocoding/gugik-uug.geocoder.js";
import { ValkeyService } from "./infra/valkey.service.js";
import { InvoicesController } from "./invoices/invoices.controller.js";
import { InvoicesService } from "./invoices/invoices.service.js";
import { JobsController } from "./jobs/jobs.controller.js";
import { JobsService } from "./jobs/jobs.service.js";
import { MailService } from "./mail/mail.service.js";
import { COMPANY_REGISTRY } from "./registry/company-registry.js";
import { MfVatRegistry } from "./registry/mf-vat.registry.js";
import { RegistryController } from "./registry/registry.controller.js";
import { RegistryService } from "./registry/registry.service.js";
import { ServicesController } from "./services/services.controller.js";
import { ServicesService } from "./services/services.service.js";
import { TenantProfileController } from "./tenant/tenant-profile.controller.js";
import { TenantProfileService } from "./tenant/tenant-profile.service.js";

@Module({})
export class AppModule {
  /** Konfiguracja przekazywana jawnie – testy podają własną bez czytania .env. */
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      global: true,
      controllers: [
        HealthController,
        AuthController,
        MfaController,
        ClientsController,
        ServicesController,
        EmployeesController,
        JobsController,
        DashboardController,
        RegistryController,
        GeocodingController,
        FeaturesController,
        TenantProfileController,
        InvoicesController,
      ],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        DatabaseService,
        ValkeyService,
        PasswordService,
        SessionStore,
        RateLimiter,
        MailService,
        MfaCrypto,
        MfaService,
        MfaChallengeStore,
        AuthService,
        ClientsService,
        ServicesService,
        EmployeesService,
        JobsService,
        DashboardService,
        { provide: COMPANY_REGISTRY, useClass: MfVatRegistry },
        RegistryService,
        {
          provide: GEOCODER,
          inject: [APP_CONFIG],
          // Domyślnie wyłączony: adresy klientów nie opuszczają aplikacji bez świadomego włączenia.
          useFactory: (config: AppConfig): Geocoder =>
            config.GEOCODER_PROVIDER === "gugik-uug"
              ? new GugikUugGeocoder(config)
              : new DisabledGeocoder(),
        },
        GeocodingService,
        TenantProfileService,
        InvoicesService,
        // Kolejność ma znaczenie: najpierw Origin (CSRF), potem sesja, na końcu role.
        { provide: APP_GUARD, useClass: OriginGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
        // Po AuthGuard: potrzebuje `req.auth` z aktualną rolą. Endpointy bez @Roles przepuszcza.
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
      exports: [APP_CONFIG, DatabaseService, ValkeyService],
    };
  }
}
