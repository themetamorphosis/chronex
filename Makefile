# `make verify` must pass before a step is accepted. Each step adds its own tests to it.
MAKEFLAGS += --jobs=4 --output-sync=target
.PHONY: verify format lint test build screen intervals looks axis dates replay jumps trading results late drawings favorites replay-speed audit

# Runs a cargo tool if it's installed. Missing ones are named at the end of verify, never skipped quietly.
has = cargo $(1) --version >/dev/null 2>&1

verify: format lint test build screen intervals looks axis dates replay jumps trading results late drawings favorites scrolling-EUR_USD scrolling-XAU_USD replay-speed audit
	@$(call has,fmt) || echo "NOT CHECKED: Rust formatting (rustfmt isn't installed)"
	@$(call has,clippy) || echo "NOT CHECKED: Rust lint (clippy isn't installed)"
	@$(call has,audit) || echo "NOT CHECKED: known security holes in Rust packages (cargo-audit isn't installed)"
	@echo "verify: everything that ran passed"

format:
	@if $(call has,fmt); then cargo fmt --all --check; fi

lint:
	@if $(call has,clippy); then cargo clippy --quiet --workspace --all-targets -- -D warnings; fi

test:
	cargo test --quiet --workspace

build:
	npm --prefix web run --silent build -- --logLevel warn
	cargo build --quiet --release

screen: build
	node web/tests/screen.test.mjs

intervals: build
	node web/tests/units.test.mjs
	node web/tests/intervals.test.mjs

looks: build
	node web/tests/looks.units.test.mjs
	node web/tests/looks.test.mjs

axis: build
	node web/tests/axis.test.mjs

dates: build
	node web/tests/dates.units.test.mjs
	node web/tests/dates.test.mjs

replay: build
	node web/tests/replay.test.mjs

jumps: build
	node web/tests/jumps.test.mjs

trading: build
	node web/tests/trading.units.test.mjs
	node web/tests/trading.test.mjs

results: build
	node web/tests/results.units.test.mjs
	node web/tests/results.test.mjs

late: build
	node web/tests/late.units.test.mjs
	node web/tests/history.units.test.mjs
	node web/tests/late.test.mjs
	node web/tests/hole.test.mjs

drawings: build
	node web/tests/drawings.units.test.mjs
	node web/tests/drawings.test.mjs
	node web/tests/gestures.test.mjs
	node web/tests/customization.test.mjs

favorites: build
	node web/tests/favorites.units.test.mjs
	node web/tests/favorites.test.mjs

# It measures time, so it waits until nothing else keeps the computer busy.
replay-speed: format lint test build screen intervals looks axis dates replay jumps trading results late drawings favorites scrolling-EUR_USD scrolling-XAU_USD
	node web/tests/replay.speed.test.mjs

scrolling-%: build
	node web/tests/scrolling.test.mjs $*

audit:
	npm --prefix web audit
	@if $(call has,audit); then cargo audit --quiet; fi

# Step 14, group 1: the line tools.
.PHONY: lines
verify: lines
replay-speed: lines

lines: build
	node web/tests/lines.units.test.mjs
	node web/tests/lines.test.mjs

# Step 14, group 2.
.PHONY: fibonacci
verify replay-speed: fibonacci
fibonacci: build
	node web/tests/fibonacci.units.test.mjs
	node web/tests/fibonacci.test.mjs

# Step 14, group 3.
.PHONY: measure
verify replay-speed: measure
measure: build
	node web/tests/measure.units.test.mjs
	node web/tests/measure.test.mjs

# Step 15: indicators and session timings.
.PHONY: indicators
verify replay-speed: indicators
indicators: build
	node web/tests/indicators.units.test.mjs
	node web/tests/indicators.test.mjs

# Step 14, group 4: channel, shapes, path and highlighter.
.PHONY: shapes
verify replay-speed: shapes
shapes: build
	node web/tests/shapes.units.test.mjs
	node web/tests/shapes.test.mjs

# Sharp icons, and the menu of a right click on the chart.
.PHONY: menus
verify replay-speed: menus
menus: build
	node web/tests/icons.units.test.mjs
	node web/tests/menus.test.mjs

# Step 16: starting the app, the daily download and backup, and the list of keys.
.PHONY: startup
verify replay-speed: startup
startup: build
	node web/tests/start.test.mjs
	node web/tests/keys.test.mjs

# Step 17: fetching prices inside the app.
.PHONY: fetching
verify replay-speed: fetching
fetching: build
	node web/tests/fetch.units.test.mjs
	node web/tests/fetch.test.mjs
	node web/tests/readymade.test.mjs

# Step 18: the ready-made program, with the page inside. In a folder of its own, so it doesn't replace the other one.
.PHONY: ready
verify replay-speed: ready
ready: build
	cargo build --quiet --release --features bundled --target-dir target/ready
	node web/tests/ready.test.mjs

# Step 19: the report.
.PHONY: report
verify replay-speed: report
report: build
	node web/tests/report.units.test.mjs
	node web/tests/report.test.mjs

# Step 21: gliding and zooming. What measures time waits until nothing else keeps the computer busy.
.PHONY: motion motion-speed
verify replay-speed: motion
motion: build
	node web/tests/motion.units.test.mjs
	node web/tests/motion.test.mjs

verify: motion-speed
motion-speed: replay-speed
	node web/tests/motion.speed.test.mjs

# Step 22: what stays when the interval changes.
.PHONY: keeping
verify replay-speed: keeping
keeping: build
	node web/tests/keeping.test.mjs
