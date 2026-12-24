.PHONY: test demo
test:
	python3 -m pytest -q
demo:
	python3 -m coplanar.cli demo apps/*.yaml -o demo.html \
	  --ask "impress:phone:button(next_slide)" --ask "impress:phone:docked(open_properties)" \
	  --ask "impress:phone:on(zoom_fit, double_tap)" --ask "inkscape:phone:button(undo)" \
	  --ask "inkscape:phone:not button(delete)" --ask "qucs-s:phone:on(open_components, full)" \
	  --ask "qucs-s:phone:button(undo)"

.PHONY: studio test-studio
studio:
	python3 examples/studio/build.py
test-studio: studio
	node --test examples/studio/test_model.js
	node examples/studio/test_ui.js
