"""Fast pretty-printed XML serialisation.

``minidom.parseString(...).toprettyxml()`` re-parses the whole document into a DOM
just to indent it; on large projects that dominated EPLAN AML / ZIP export time.
``ElementTree.indent`` produces the same layout directly on the existing tree.
"""

from __future__ import annotations

import xml.etree.ElementTree as ET

XML_DECLARATION = '<?xml version="1.0" encoding="utf-8"?>\n'


def pretty_xml(root: ET.Element, indent: str = "  ") -> str:
    ET.indent(root, space=indent)
    return XML_DECLARATION + ET.tostring(root, encoding="unicode") + "\n"
