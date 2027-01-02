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

    def test_a_dump_that_is_not_xml_holds_nothing(self):
        self.assertEqual(core_path.nodes_of("ERROR: could not get idle state."), [])


if __name__ == "__main__":
    unittest.main()
