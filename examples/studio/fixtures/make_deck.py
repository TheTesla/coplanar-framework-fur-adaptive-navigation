from pptx import Presentation
from pptx.util import Inches as I, Pt
from pptx.enum.shapes import MSO_SHAPE, MSO_CONNECTOR
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN
import io,sys
from PIL import Image
p=Presentation(); s=p.slides.add_slide(p.slide_layouts[1]); s.shapes.title.text="Anlage im Überblick"
b=s.placeholders[1].text_frame; b.text="Erster Punkt, der so lang ist, dass er in dieser Breite ganz sicher umbrochen werden muss"; q=b.add_paragraph(); q.text="Unterpunkt"; q.level=1
s=p.slides.add_slide(p.slide_layouts[6])
r=s.shapes.add_shape(MSO_SHAPE.RECTANGLE,I(1),I(1),I(3),I(1.5)); r.fill.solid(); r.fill.fore_color.rgb=RGBColor(0xE4,0,0x2B); r.text_frame.text="Schütz"; r.text_frame.paragraphs[0].alignment=PP_ALIGN.CENTER
s.shapes.add_shape(MSO_SHAPE.OVAL,I(5),I(1),I(2),I(1.5))
c=s.shapes.add_connector(MSO_CONNECTOR.STRAIGHT,I(4),I(1.75),I(5),I(1.75))
g=s.shapes.add_group_shape(); g.shapes.add_shape(MSO_SHAPE.RECTANGLE,I(1),I(4),I(1),I(1)); g.shapes.add_shape(MSO_SHAPE.CHEVRON,I(2.5),I(4),I(1),I(1))
im=io.BytesIO(); Image.new('RGB',(400,200),(20,140,80)).save(im,'PNG'); im.seek(0); s.shapes.add_picture(im,I(5),I(4),I(2),I(1))
t=s.shapes.add_table(2,2,I(7.2),I(4),I(2.4),I(1)).table; t.cell(0,0).text="Klemme"; t.cell(0,1).text="Ziel"; t.cell(1,0).text="X1:1"; t.cell(1,1).text="K1:13"
p.save(sys.argv[1])
