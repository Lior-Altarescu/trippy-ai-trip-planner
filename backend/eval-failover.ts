import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Use a disposable database so a previously warmed developer cache cannot mask a regression.
const dir = mkdtempSync(join(tmpdir(), "trippy-places-"));
try {
  for (const phase of ["cold", "offline"]) {
    console.log(
      phase === "cold"
        ? "Cold cache with forced Photon failure"
        : "Restart with all venue network access blocked",
    );
    const run = Bun.spawnSync(
      [process.execPath, join(import.meta.dir, "eval-live.ts")],
      {
        stdout: "inherit",
        stderr: "inherit",
        env: {
          ...process.env,
          PHOTON_DISABLED: phase === "cold" ? "0" : "1",
          PLACE_CACHE_PATH: join(dir, "places.sqlite"),
          TRIPPY_EVAL_PHASE: phase,
        },
      },
    );
    if (run.exitCode !== 0) {
      process.exitCode = run.exitCode || 1;
      break;
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
