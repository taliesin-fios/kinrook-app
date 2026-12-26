"""Render KINROOK_SURFACE_PRO.md to KinRook_Surface_Pro_Setup.pdf (reportlab)."""
import re, sys, os
from xml.sax.saxutils import escape
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import inch
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, HRFlowable

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = os.path.join(root, 'KINROOK_SURFACE_PRO.md')
out = os.path.join(root, 'KinRook_Surface_Pro_Setup.pdf')
b = getSampleStyleSheet()
st = {
  'h1': ParagraphStyle('h1', parent=b['Heading1'], fontSize=18, spaceAfter=6),
  'h2': ParagraphStyle('h2', parent=b['Heading2'], fontSize=13, spaceBefore=10, spaceAfter=4),
  'h3': ParagraphStyle('h3', parent=b['Heading3'], fontSize=11, spaceBefore=6, spaceAfter=2),
  'p':  ParagraphStyle('p', parent=b['Normal'], fontSize=9.5, leading=13, spaceAfter=3),
  'li': ParagraphStyle('li', parent=b['Normal'], fontSize=9.5, leading=13, leftIndent=14, spaceAfter=2),
}
def inline(t):
    t = escape(t)
    t = re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', t)
    t = re.sub(r'`(.+?)`', r'<font face="Courier">\1</font>', t)
    return t
flow = []
for line in open(src, encoding='utf-8').read().splitlines():
    if not line.strip(): continue
    if line.strip() == '---': flow.append(HRFlowable(width='100%')); continue
    m = re.match(r'(#{1,3}) (.*)', line)
    if m: flow.append(Paragraph(inline(m.group(2)), st['h%d' % len(m.group(1))])); continue
    m = re.match(r'- \[ \] (.*)', line)
    if m: flow.append(Paragraph('[&nbsp;&nbsp;&nbsp;] ' + inline(m.group(1)), st['li'])); continue
    m = re.match(r'(?:- |\d+\. )(.*)', line)
    if m:
        bullet = line.split(' ')[0]
        bullet = '&bull;' if bullet == '-' else bullet
        flow.append(Paragraph(bullet + ' ' + inline(m.group(1)), st['li'])); continue
    flow.append(Paragraph(inline(line), st['p']))
SimpleDocTemplate(out, pagesize=letter, leftMargin=.7*inch, rightMargin=.7*inch,
                  topMargin=.7*inch, bottomMargin=.7*inch, title='KinRook on the Surface Pro').build(flow)
print(out)
