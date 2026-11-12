import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { Public } from "../auth/public.decorator.js";
import { DatabaseService } from "../infra/database.service.js";
import { ValkeyService } from "../infra/valkey.service.js";

type State = "up" | "down";

export interface HealthReport {
  status: "ok" | "error";
  db: State;
  queue: State;
}

/** Dostępny bez logowania – monitoring i load balancer. */
@Public()
@Controller("health")
export class HealthController {
  constructor(
    private readonly db: DatabaseService,
    private readonly valkey: ValkeyService,
  ) {}

  /** 200 gdy wszystkie zależności działają, 503 gdy którakolwiek nie odpowiada. */
  @Get()
  async check(): Promise<HealthReport> {
    const [dbUp, queueUp] = await Promise.all([this.db.isUp(), this.valkey.isUp()]);
    const report: HealthReport = {
      status: dbUp && queueUp ? "ok" : "error",
      db: dbUp ? "up" : "down",
      queue: queueUp ? "up" : "down",
    };
    if (report.status === "error") throw new ServiceUnavailableException(report);
    return report;
  }
}
