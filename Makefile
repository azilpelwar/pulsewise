# Harness Makefile — targets assume the app was created with /scaffold.
# Ports and the health route live in harness.env; the scripts read it (scripts/harness-env.sh).
# Per-phase durations of every make check: .harness/timings.log
.PHONY: eval up down logs db test lint typecheck check e2e redteam attack deps load fresh-clone spec-audit auto auto-status

# Local work always uses the same compose files, so `make db` and `make up` never disagree and recreate each other's
# containers. docker-compose.dev.yml only publishes Postgres on 127.0.0.1:DB_DEV_PORT for tests. A fresh clone
# (`docker compose up`, `make fresh-clone`) uses the base file alone.
# Capabilities from harness.env (CAP_DB=none: no Postgres, so targets that need it skip `make db`).
CAP_DB := $(shell bash -c '. ./scripts/harness-env.sh >/dev/null 2>&1; echo $$CAP_DB')
DB_DEP := $(if $(filter none,$(CAP_DB)),,db)

COMPOSE := docker compose -f docker-compose.yml $(if $(wildcard docker-compose.dev.yml),-f docker-compose.dev.yml)

up:            ## start app + db (dev: base + dev override)
	$(COMPOSE) up --build

down:          ## stop and remove volumes
	$(COMPOSE) down -v

logs:
	$(COMPOSE) logs -f app

db:            ## start only Postgres, published on 127.0.0.1:DB_DEV_PORT for local tests (no-op when CAP_DB=none)
	@if [ "$(CAP_DB)" = "none" ]; then echo "CAP_DB=none: no database"; else $(COMPOSE) up -d --wait db; fi

test: $(DB_DEP)
	npm test

lint:
	npm run lint

typecheck:
	npm run typecheck

check: $(DB_DEP)      ## lint + typecheck + format + tests — the definition of done (FORCE=1: ignore the pass cache)
	./scripts/check.sh

e2e: $(DB_DEP)       ## UI only: Playwright end-to-end + axe (starts fresh API and web servers on E2E_*_PORT itself)
	@[ -f web/package.json ] || { echo "No web/ — this project has no UI."; exit 0; }
	./scripts/e2e-ports.sh
	npm --prefix web run e2e

attack:        ## isolated attacker (spec + running app only) writes new probes into redteam/; AREA=<area> (make up first)
	./scripts/attack-sandbox.sh start $(or $(AREA),all) && ./scripts/attack-sandbox.sh wait && ./scripts/attack-sandbox.sh collect

deps:          ## dependency report: outdated packages and audit findings (API and web); /deps acts on it
	-npm outdated
	-npm audit --omit=dev
	@[ ! -f web/package.json ] || { npm --prefix web outdated; npm --prefix web audit --omit=dev; true; }

redteam:       ## black-box attacks on the running app (written by /redteam; make up first)
	@[ -x redteam/run.sh ] || { echo "No redteam/run.sh yet: run /redteam in Claude Code first."; exit 1; }
	./redteam/run.sh

load:          ## k6 benchmark on an isolated, freshly seeded stack (own compose project + volume); see load/bench.sh
	./load/bench.sh

eval:          ## LLM products only: run the live eval sets in test/evals/ (never part of make check)
	@npm run -s eval 2>/dev/null || echo "No eval script: only products with CAP_LLM=yes have evals (harness/rules/llm.md)."

spec-audit:    ## spec vs delivered: coverage of every spec id, status per requirement, gaps (RELEASE=1: fail on unaccepted gaps)
	./scripts/spec-audit.sh $(if $(RELEASE),--release)

fresh-clone:   ## prove a fresh clone starts with only `docker compose up`, within BOOT_TIMEOUT
	./scripts/fresh-clone-check.sh

auto:          ## auto mode, headless: preflight, then every step with claude -p (scripts/autopilot.sh; rerun to resume)
	./scripts/autopilot.sh

auto-status:   ## auto mode progress, open blockers, estimated spend
	./scripts/autopilot.sh status

# Project-specific targets (data pipelines, approvals, a `spec-check` data-coverage checker, ...) go in Makefile.local,
# which is not a harness file: agents may edit it, and harness updates never overwrite it.
-include Makefile.local
