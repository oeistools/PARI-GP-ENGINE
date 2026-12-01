# (c) PARI-GP-ENGINE 2026
# PARI-GP-ENGINE — a Quarto execution engine and syntax highlighter for
# PARI/GP
#
# Common targets:
#   make build     compile src/pari-gp.ts to pari-gp.js
#   make syntax    pari-gp.xml and catalog/ from the installed gp
#   make test      render the test documents and check them
#   make clean-install  install the extension and render with it
#   make examples  render everything under examples/
#   make check     doctor, lint, build, syntax, tests, examples
#   make release   check, then tag the version (bump it first)
#   make clean     remove rendered output

GP      ?= gp
QUARTO  ?= quarto
PYTHON  ?= python3
RUFF    ?= ruff
# The Deno that Quarto ships, for `deno fmt`; a deno on PATH otherwise.
DENO    ?= $(firstword $(wildcard $(dir $(realpath $(shell \
             command -v $(QUARTO))))tools/*/deno) deno)
WIDTHS  := --skip '(^|/)pari-gp\.(js|xml)$$' --skip '^catalog/'

EXT_DIR := _extensions/pari-gp
ENGINE  := $(EXT_DIR)/pari-gp.js
SOURCE  := src/pari-gp.ts
SYNTAX  := $(EXT_DIR)/pari-gp.xml
VERSION := $(shell cat VERSION)
FILES   := _extension.yml pari-gp.js pari-gp.xml
DIST    := dist/pari-gp-$(if $(V),$(V),$(VERSION))

.DEFAULT_GOAL := help
.PHONY: help setup build syntax test examples check doctor clean distclean
.PHONY: version bump-version clean-install package release-check tag
.PHONY: release docs docs-preview lint format

help: ## Show this help
	@echo "PARI-GP-ENGINE $(VERSION)"
	@echo
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) \
	  | awk 'BEGIN {FS = ":.*?## "}; \
	    {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'

setup: ## Not applicable: nothing to install here; see make doctor
	@echo "setup: not applicable in this project. The extension needs"
	@echo "Quarto and PARI/GP installed; 'make doctor' checks both."

build: $(ENGINE) ## Compile the TypeScript engine to JavaScript

$(ENGINE): $(SOURCE)
	$(QUARTO) call build-ts-extension $(SOURCE)

syntax: ## Regenerate the syntax definition and catalog/ from gp
	$(PYTHON) tools/gen_xml.py $(GP) $(SYNTAX)
	@$(PYTHON) -c "import xml.dom.minidom as m; m.parse('$(SYNTAX)')" \
	  && echo "$(SYNTAX): well-formed"
	$(PYTHON) tools/gen_catalog.py $(GP) catalog

test: build ## Render the test documents and check their output
	./tests/run-tests.sh

clean-install: ## Install the extension in an empty directory and render
	./tests/clean-install.sh $(if $(REF),$(REF),)

examples: build ## Render every document under examples/
	$(QUARTO) render examples

docs: build ## Render the documentation site into docs/_site
	$(QUARTO) render docs

docs-preview: build ## Serve the documentation site with live reload
	$(QUARTO) preview docs

lint: ## Lint Python, TypeScript, Markdown and every line's width
	$(RUFF) check tools/
	$(RUFF) format --check tools/
	$(DENO) fmt --check --line-width 79 $(SOURCE)
	$(PYTHON) tools/check_markdown.py *.md
	$(PYTHON) tools/check_widths.py $(WIDTHS)

format: ## Reformat Python and TypeScript, fix mechanical Markdown rules
	$(RUFF) format tools/
	$(RUFF) check --fix tools/
	$(DENO) fmt --line-width 79 $(SOURCE)
	$(PYTHON) tools/check_markdown.py --fix *.md

doctor: ## Report whether Quarto, PARI/GP and the engine are usable
	@./install.sh --check

check: doctor lint build ## Run every check: lint, syntax, tests and examples
	@$(PYTHON) -c "import xml.dom.minidom as m; m.parse('$(SYNTAX)')" \
	  && echo "$(SYNTAX): well-formed"
	@$(MAKE) --no-print-directory test
	@$(MAKE) --no-print-directory examples

package: build ## Build the release archives into dist/
	@rm -rf dist && mkdir -p dist
	@tar --transform 's,^,pari-gp/,' -czf $(DIST).tar.gz \
	   -C $(EXT_DIR) $(FILES)
	@cd $(EXT_DIR) && zip -qr $(CURDIR)/$(DIST).zip $(FILES)
	@ls -l dist

# The changelog heading may date a version with " - " or " — ".
release-check: ## Check VERSION, manifest, CITATION and CHANGELOG agree
	@v="$(if $(V),$(V),$(VERSION))"; fail=0; \
	 bad() { echo "$$1 is $$2, expected $$v" >&2; fail=1; }; \
	 got="$$(cat VERSION)"; [ "$$got" = "$$v" ] || bad VERSION "$$got"; \
	 got="$$(sed -n 's/^version: *//p' $(EXT_DIR)/_extension.yml)"; \
	 [ "$$got" = "$$v" ] || bad "$(EXT_DIR)/_extension.yml" "$$got"; \
	 got="$$(sed -n 's/^version: *//p' CITATION.cff)"; \
	 [ "$$got" = "$$v" ] || bad CITATION.cff "$$got"; \
	 grep -q "^## \[$$v\]" CHANGELOG.md || { \
	   echo "CHANGELOG.md has no section for $$v" >&2; fail=1; }; \
	 want="$$(sed -n "s/^## \[$$v\] [—-] //p" CHANGELOG.md | head -1)"; \
	 got="$$(sed -n \
	   's/^date-released: *"\{0,1\}\([0-9-]*\).*/\1/p' CITATION.cff)"; \
	 [ -n "$$want" ] && [ "$$got" != "$$want" ] && { \
	   echo "CITATION.cff date-released is $$got, but CHANGELOG.md" \
	     "dates $$v to $$want" >&2; fail=1; }; \
	 [ $$fail -eq 0 ] && echo "version $$v is consistent everywhere"; \
	 exit $$fail

tag: release-check ## Tag the commit and push it: the release workflow runs
	@v="$(VERSION)"; \
	 git diff --quiet || { echo "working tree is dirty" >&2; exit 1; }; \
	 git tag -a "v$$v" -m "PARI-GP-ENGINE v$$v" && \
	 git push origin "v$$v" && \
	 echo "pushed v$$v — the release workflow takes it from here"

release: ## Run every check, then tag (after make bump-version V=x.y.z)
	@$(MAKE) --no-print-directory check
	@$(MAKE) --no-print-directory tag

clean: ## Remove rendered documents and caches
	rm -rf .quarto _site docs/_site docs/.quarto _freeze dist
	rm -rf tests/freeze/_freeze tests/freeze/.quarto
	rm -f examples/*.html tests/cases/*.html tests/cases/*.md
	rm -f tests/expect-fail/*.html tests/freeze/*.html
	rm -rf examples/*_files tests/cases/*_files tests/expect-fail/*_files
	rm -rf docs/*_files

distclean: clean ## Also remove the compiled engine
	rm -f $(ENGINE)

version: ## Print the current version
	@echo $(VERSION)

bump-version: ## Set the version everywhere: make bump-version V=0.2.0
	@test -n "$(V)" || { echo "usage: make bump-version V=x.y.z" >&2; \
	  exit 1; }
	@echo "$(V)" > VERSION
	@sed -i.bak -E 's/^version: .*/version: $(V)/' $(EXT_DIR)/_extension.yml \
	  && rm -f $(EXT_DIR)/_extension.yml.bak
	@sed -i.bak -E 's/^version: .*/version: $(V)/' CITATION.cff \
	  && rm -f CITATION.cff.bak
	@sed -i.bak -E \
	  's/^date-released: .*/date-released: "$(shell date +%F)"/' \
	  CITATION.cff && rm -f CITATION.cff.bak
	@echo "version is now $(V), released $(shell date +%F)"
