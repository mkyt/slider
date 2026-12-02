# Builds a slider deck. `make help` lists the targets.
#
#   make dev     GUI editor (editor + live preview)  make pdf    PDF into out/
#   make show    slideshow (live reload)             make all    PDF + PNG + PPTX + HTML
#   make doctor  checks (glyphs, images, unused files)  make handout  slides + notes (A4 PDF)
#
# Variables can be overridden: make pdf DECK=talk.md OUT=build

# Use the slider installed in the project (node_modules/.bin) if there is one, otherwise slider on PATH
SLIDER ?= $(shell if [ -x node_modules/.bin/slider ]; then echo node_modules/.bin/slider; else echo slider; fi)
DECK   ?= %%DECK%%
OUT    ?= out
DIST   ?= dist
PORT   ?= 3030
THEME  ?= %%THEME%%
# PNG / PPTX resolution (2 gives 3840x2160)
SCALE  ?= 1
# final: one page per slide / all: one page per step
STEPS  ?= final

EXPORT = $(SLIDER) export $(DECK) -o $(OUT) --scale $(SCALE) --steps $(STEPS)

.PHONY: help dev show pdf png pptx handout notes html html-baked all doctor steps styleguide clean

help: ## list the targets
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN { FS = ":.*## " } { printf "  %-12s %s\n", $$1, $$2 }'

dev: ## GUI editor (editor + live preview; opens the browser)
	$(SLIDER) dev $(DECK) --edit --port $(PORT)

show: ## slideshow (live reload; opens the browser; p for the presenter view)
	$(SLIDER) dev $(DECK) --open --port $(PORT)

pdf: ## export a PDF into $(OUT)/
	$(EXPORT) --pdf

png: ## export one PNG per slide into $(OUT)/<deck>-png/
	$(EXPORT) --png

pptx: ## export a PPTX (images + speaker notes) into $(OUT)/
	$(EXPORT) --pptx

handout: ## export an A4 PDF with each slide and its speaker notes into $(OUT)/
	$(EXPORT) --handout

notes: ## export the speaker notes as Markdown into $(OUT)/
	$(EXPORT) --notes

html: ## static HTML into $(DIST)/ (index.html can be opened directly)
	$(SLIDER) build $(DECK) -o $(DIST)

html-baked: ## static HTML with the fit results embedded (scales do not change where it is opened)
	$(SLIDER) build $(DECK) -o $(DIST) --bake-fit

all: ## PDF + PNG + PPTX + static HTML
	$(EXPORT) --pdf --png --pptx
	$(SLIDER) build $(DECK) -o $(DIST)

doctor: ## checks (compile and render warnings, missing glyphs, remote images, unused files)
	$(SLIDER) doctor $(DECK)

steps: ## what happens at each step of each slide, with source lines
	$(SLIDER) steps $(DECK)

styleguide: ## write a deck showing every layout and style of the theme to styleguide.md and preview it
	$(SLIDER) styleguide $(THEME) -o styleguide.md
	$(SLIDER) dev styleguide.md --open --port $(PORT)

clean: ## remove the outputs
	rm -rf $(OUT) $(DIST)
