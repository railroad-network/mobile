import importlib.util
import pathlib
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parents[2] / "ci" / "e2e" / "core_path.py"
spec = importlib.util.spec_from_file_location("core_path", SCRIPT)
core_path = importlib.util.module_from_spec(spec)
spec.loader.exec_module(core_path)

SCREEN = """<hierarchy>
  <node text="Your signature" content-desc="" resource-id="" bounds="[0,0][100,40]" />
  <node text="Continue" content-desc="" resource-id="" bounds="[0,40][100,80]" />
  <node text="" content-desc="Continue" resource-id="" bounds="[0,80][100,120]" />
  <node text="" content-desc="Confirmation code A B C D E 1 2 3 4 5" resource-id="" bounds="[0,120][100,160]" />
</hierarchy>"""


class Screens(unittest.TestCase):
    def setUp(self):
        self.nodes = core_path.nodes_of(SCREEN)

    def test_a_label_is_preferred_to_the_same_words_in_a_text(self):
        node = core_path.find(self.nodes, "Continue")
        self.assertEqual(core_path.centre(node), (50, 100))

    def test_a_label_is_matched_whole_unless_a_prefix_is_asked_for(self):
        self.assertIsNone(core_path.find(self.nodes, "Confirmation code "))
        node = core_path.find(self.nodes, "Confirmation code ", prefix=True)
        self.assertEqual(core_path.said_after(node, "Confirmation code ").replace(" ", ""), "ABCDE12345")

    def test_the_lowest_of_two_is_the_tab(self):
        node = core_path.find(self.nodes, "Continue", lowest=True)
        self.assertEqual(core_path.centre(node), (50, 100))
        screen = '<hierarchy><node text="Send" bounds="[0,0][10,10]" /><node text="Send" bounds="[0,90][10,100]" /></hierarchy>'
        node = core_path.find(core_path.nodes_of(screen), "Send", lowest=True)
        self.assertEqual(core_path.centre(node), (5, 95))
        screen = '<hierarchy><node content-desc="Send" bounds="[0,0][10,10]" /><node text="Send" bounds="[0,90][10,100]" /></hierarchy>'
        node = core_path.find(core_path.nodes_of(screen), "Send", lowest=True)
        self.assertEqual(core_path.centre(node), (5, 95))

    def test_the_standing_row_is_found_before_and_after_its_score(self):
        for title in ("Your reputation", "newcomer · 0.00"):
            self.assertTrue(core_path.matches(title, core_path.STANDING_ROW, prefix=False), title)
        self.assertFalse(core_path.matches("Your standing", core_path.STANDING_ROW, prefix=False))

    def test_every_screen_on_the_tour_is_named_in_the_table(self):
        for tab, row, shows, name in core_path.TOUR:
            keys = [tab, shows] + ([row] if isinstance(row, str) else [])
            self.assertEqual([key for key in keys if key not in core_path.TEXT], [], name)

    def test_what_is_scrolled_out_of_view_is_not_there_to_press(self):
        # Android gives it a top below its bottom, and the middle of that is
        # on whatever covers the place.
        screen = '<hierarchy><node content-desc="No" bounds="[63,2205][1017,2033]" /></hierarchy>'
        self.assertIsNone(core_path.find(core_path.nodes_of(screen), "No"))

    def test_a_row_is_not_mistaken_for_the_heading_over_it(self):
        screen = '<hierarchy><node text="Notifications" content-desc="" bounds="[0,0][100,40]" /></hierarchy>'
        nodes = core_path.nodes_of(screen)
        self.assertIsNone(core_path.find(nodes, "Notifications", spoken=True))
        self.assertIsNotNone(core_path.find(nodes, "Notifications"))

    def test_a_field_that_did_not_take_the_words_is_typed_again(self):
        missed = {"text": "station.local", "password": "false"}
        self.assertFalse(core_path.landed(missed, "10.0.2.2"))
        self.assertTrue(core_path.landed({"text": "10.0.2.2", "password": "false"}, "10.0.2.2"))
        # A passphrase field does not say what is in it.
        self.assertTrue(core_path.landed({"text": "", "password": "true"}, "anything"))

    def test_a_dump_that_is_not_xml_holds_nothing(self):
        self.assertEqual(core_path.nodes_of("ERROR: could not get idle state."), [])


if __name__ == "__main__":
    unittest.main()
