from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import inch
from reportlab.lib import colors
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle,
    HRFlowable, KeepTogether
)
from reportlab.lib.enums import TA_LEFT, TA_CENTER

# ── Output path ────────────────────────────────────────────────────────────────
OUTPUT = r"C:\KinRook\KinRook_Surface_Pro_Setup.pdf"

# ── Colours ────────────────────────────────────────────────────────────────────
DARK    = colors.HexColor("#1a1f2e")
ACCENT  = colors.HexColor("#c0392b")
SURFACE = colors.HexColor("#2a3044")
MUTED   = colors.HexColor("#64748b")
WHITE   = colors.white
LIGHT   = colors.HexColor("#f1f5f9")
GREEN   = colors.HexColor("#16a34a")
ORANGE  = colors.HexColor("#d97706")
BLUE    = colors.HexColor("#1d4ed8")

# ── Styles ─────────────────────────────────────────────────────────────────────
base = getSampleStyleSheet()

def S(name, parent="Normal", **kw):
    return ParagraphStyle(name, parent=base[parent], **kw)

styles = {
    "title":    S("title",    "Title",
                  fontSize=26, textColor=WHITE, leading=32,
                  spaceAfter=4, fontName="Helvetica-Bold"),
    "subtitle": S("subtitle", "Normal",
                  fontSize=11, textColor=colors.HexColor("#94a3b8"),
                  leading=16, spaceAfter=2, fontName="Helvetica"),
    "h1":       S("h1",       "Heading1",
                  fontSize=14, textColor=WHITE, leading=20,
                  spaceBefore=6, spaceAfter=4, fontName="Helvetica-Bold"),
    "h2":       S("h2",       "Heading2",
                  fontSize=11, textColor=colors.HexColor("#cbd5e1"),
                  leading=16, spaceBefore=4, spaceAfter=2,
                  fontName="Helvetica-BoldOblique"),
    "body":     S("body",     "Normal",
                  fontSize=10, textColor=colors.HexColor("#e2e8f0"),
                  leading=15, spaceAfter=4, fontName="Helvetica"),
    "code":     S("code",     "Normal",
                  fontSize=9,  textColor=colors.HexColor("#86efac"),
                  leading=13, spaceAfter=3,
                  backColor=colors.HexColor("#0f172a"),
                  fontName="Courier", leftIndent=8, rightIndent=8,
                  borderPadding=(4,6,4,6)),
    "note":     S("note",     "Normal",
                  fontSize=9,  textColor=colors.HexColor("#fde68a"),
                  leading=13, spaceAfter=3, fontName="Helvetica-Oblique",
                  leftIndent=10),
    "step":     S("step",     "Normal",
                  fontSize=10, textColor=colors.HexColor("#e2e8f0"),
                  leading=15, spaceAfter=3, fontName="Helvetica",
                  leftIndent=16),
    "label":    S("label",    "Normal",
                  fontSize=8,  textColor=colors.HexColor("#94a3b8"),
                  leading=11, fontName="Helvetica-Bold"),
    "value":    S("value",    "Normal",
                  fontSize=10, textColor=WHITE,
                  leading=14, fontName="Helvetica-Bold"),
    "warn":     S("warn",     "Normal",
                  fontSize=9,  textColor=colors.HexColor("#fca5a5"),
                  leading=13, fontName="Helvetica-Oblique", leftIndent=10),
}

# ── Helpers ────────────────────────────────────────────────────────────────────
def HR():
    return HRFlowable(width="100%", thickness=1,
                      color=colors.HexColor("#334155"), spaceAfter=6)

def sp(h=6):
    return Spacer(1, h)

def section_header(text, icon=""):
    """Dark banner with white bold text — used for each numbered section."""
    tbl = Table([[Paragraph(f"{icon}  {text}", styles["h1"])]], colWidths=[6.5*inch])
    tbl.setStyle(TableStyle([
        ("BACKGROUND",  (0,0), (-1,-1), SURFACE),
        ("LEFTPADDING",  (0,0), (-1,-1), 10),
        ("RIGHTPADDING", (0,0), (-1,-1), 10),
        ("TOPPADDING",   (0,0), (-1,-1), 8),
        ("BOTTOMPADDING",(0,0), (-1,-1), 8),
        ("ROUNDEDCORNERS", [4]),
    ]))
    return tbl

def numbered_steps(items):
    """Numbered list with dark bullet cells."""
    rows = []
    for i, text in enumerate(items, 1):
        rows.append([
            Paragraph(str(i), ParagraphStyle("num", parent=base["Normal"],
                fontSize=9, textColor=ACCENT, fontName="Helvetica-Bold",
                alignment=TA_CENTER)),
            Paragraph(text, styles["step"]),
        ])
    tbl = Table(rows, colWidths=[0.3*inch, 6.1*inch])
    tbl.setStyle(TableStyle([
        ("VALIGN",        (0,0), (-1,-1), "TOP"),
        ("LEFTPADDING",   (0,0), (-1,-1), 4),
        ("RIGHTPADDING",  (0,0), (-1,-1), 4),
        ("TOPPADDING",    (0,0), (-1,-1), 2),
        ("BOTTOMPADDING", (0,0), (-1,-1), 2),
    ]))
    return tbl

def code_block(lines):
    """Monospace dark block — list of strings."""
    joined = "<br/>".join(lines)
    return Paragraph(joined, styles["code"])

def ref_table(rows, col_widths=None):
    """Two-column reference / quick-look table."""
    if col_widths is None:
        col_widths = [2.5*inch, 4.0*inch]
    data = [[Paragraph(r[0], styles["label"]),
             Paragraph(r[1], styles["value"])] for r in rows]
    tbl = Table(data, colWidths=col_widths)
    tbl.setStyle(TableStyle([
        ("BACKGROUND",   (0,0), (-1,-1), colors.HexColor("#1e293b")),
        ("BACKGROUND",   (0,0), (0,-1),  colors.HexColor("#0f172a")),
        ("LEFTPADDING",  (0,0), (-1,-1), 10),
        ("RIGHTPADDING", (0,0), (-1,-1), 10),
        ("TOPPADDING",   (0,0), (-1,-1), 7),
        ("BOTTOMPADDING",(0,0), (-1,-1), 7),
        ("LINEBELOW",    (0,0), (-1,-2), 0.5, colors.HexColor("#334155")),
        ("ROUNDEDCORNERS", [4]),
    ]))
    return tbl

# ── Cover header (dark banner across full page width) ─────────────────────────
def cover_block():
    data = [[
        Paragraph("KinRook", styles["title"]),
        Paragraph("Transfer to Surface Pro 6", styles["subtitle"]),
    ]]
    tbl = Table(data, colWidths=[2.5*inch, 4.0*inch])
    tbl.setStyle(TableStyle([
        ("BACKGROUND",   (0,0), (-1,-1), DARK),
        ("LEFTPADDING",  (0,0), (-1,-1), 14),
        ("RIGHTPADDING", (0,0), (-1,-1), 14),
        ("TOPPADDING",   (0,0), (-1,-1), 14),
        ("BOTTOMPADDING",(0,0), (-1,-1), 14),
        ("VALIGN",       (0,0), (-1,-1), "MIDDLE"),
        ("ROUNDEDCORNERS", [6]),
    ]))
    return tbl

# ── Build story ────────────────────────────────────────────────────────────────
story = []

# Cover
story += [cover_block(), sp(4),
          Paragraph("Step-by-step guide — no coding required.", styles["body"]),
          HR(), sp(4)]

# ── BEFORE YOU START ──────────────────────────────────────────────────────────
story += [
    KeepTogether([
        section_header("Before You Start", ""),
        sp(6),
        Paragraph("Do these two things on the <b>original computer</b> first, "
                  "before you touch the Surface Pro.", styles["body"]),
        sp(4),
        styles["h2"] and None,
    ]),
]
story.pop()  # remove None

story += [
    Paragraph("A  —  Export your family data", styles["h2"]),
    numbered_steps([
        "Open KinRook in your browser.",
        "Click the <b>lock icon</b> (top-right corner).",
        "Enter your parent PIN:  <b>0000</b>  (four zeros).",
        "In Family Settings, scroll down to <b>Backup &amp; Transfer</b>.",
        'Click <b>"Export family data"</b>.',
        "A <b>.json file</b> will download — save it to a USB drive or email it to yourself.",
    ]),
    sp(6),
    Paragraph("B  —  Copy the app folder", styles["h2"]),
    Paragraph("Copy the entire <b>FamCal</b> folder (currently at "
              "<b>C:\\KinRook</b>) to a USB drive "
              "or shared location (OneDrive, Google Drive, network share).",
              styles["body"]),
    Paragraph("Include the <b>dist</b> sub-folder — it contains the built app "
              "and saves you a rebuild step on the Surface.", styles["note"]),
    sp(8), HR(), sp(4),
]

# ── STEP 1: Node.js ────────────────────────────────────────────────────────────
story += [
    KeepTogether([
        section_header("Step 1  —  Install Node.js on the Surface Pro", ""),
        sp(6),
        Paragraph("Node.js is the engine that runs the app. You only install "
                  "it once.", styles["body"]),
        sp(4),
        numbered_steps([
            "Open <b>Chrome</b> or <b>Edge</b> on the Surface Pro.",
            'Go to  <b>https://nodejs.org</b>',
            'Click the big green  <b>"LTS"</b>  download button.',
            "Run the installer — click <b>Next → Accept → Install</b> through every screen.",
            "<b>Restart the Surface Pro</b> when the installer finishes.",
        ]),
        sp(6),
        Paragraph("Verify it worked:", styles["h2"]),
        numbered_steps([
            "Press <b>Windows key</b>, type  <b>cmd</b>, press Enter.",
            "In the black window type:",
        ]),
        sp(2),
        code_block(["node --version"]),
        sp(2),
        Paragraph("You should see a version number like  <b>v22.x.x</b>.  "
                  "If you see an error, restart the computer and try again.",
                  styles["note"]),
    ]),
    sp(8), HR(), sp(4),
]

# ── STEP 2: Copy the folder ────────────────────────────────────────────────────
story += [
    KeepTogether([
        section_header("Step 2  —  Put the FamCal Folder on the Surface Pro", ""),
        sp(6),
        numbered_steps([
            "Plug in the USB drive (or open your cloud sync folder).",
            "Copy the <b>FamCal</b> folder to a location you can remember, for example:",
        ]),
        sp(2),
        code_block(["C:\\KinRook\\FamCal"]),
        sp(2),
        Paragraph("Tip: put it directly on the C: drive — shorter paths are "
                  "easier to type in the next steps.", styles["note"]),
    ]),
    sp(8), HR(), sp(4),
]

# ── STEP 3: Install packages ───────────────────────────────────────────────────
story += [
    KeepTogether([
        section_header("Step 3  —  Install Packages  (first time only)", ""),
        sp(6),
        Paragraph("This downloads the libraries the app needs.  It takes "
                  "1–2 minutes and only has to be done once.", styles["body"]),
        sp(4),
        numbered_steps([
            "Open <b>File Explorer</b> and navigate to the <b>FamCal</b> folder "
            "(e.g. C:\\KinRook\\FamCal).",
            "Click in the <b>address bar</b> at the top of the window.",
            "Type  <b>cmd</b>  and press <b>Enter</b> — a Command Prompt opens "
            "already inside the FamCal folder.",
            "Type the command below and press Enter:",
        ]),
        sp(2),
        code_block(["npm install"]),
        sp(2),
        Paragraph("Wait for it to finish.  You will see a lot of text — that "
                  "is normal.  It is done when you see the blinking cursor again.",
                  styles["note"]),
    ]),
    sp(8), HR(), sp(4),
]

# ── STEP 4: Build (optional) ──────────────────────────────────────────────────
story += [
    KeepTogether([
        section_header("Step 4  —  Build the App  (skip if dist folder exists)", ""),
        sp(6),
        Paragraph("If you copied the <b>dist</b> folder from the original "
                  "computer, <b>skip this step entirely</b>.  Only run the "
                  "build if the dist folder is missing.", styles["body"]),
        sp(4),
        Paragraph("In the same Command Prompt window, type:", styles["body"]),
        sp(2),
        code_block(["npm run build"]),
        sp(2),
        Paragraph("Takes about 30 seconds.  When done you will see "
                  '"built in Xms" — then you are ready.', styles["note"]),
    ]),
    sp(8), HR(), sp(4),
]

# ── STEP 5: Run the app ────────────────────────────────────────────────────────
story += [
    KeepTogether([
        section_header("Step 5  —  Start KinRook", ""),
        sp(6),
        Paragraph("Every time you want to use KinRook, open a Command Prompt "
                  "in the FamCal folder and run:", styles["body"]),
        sp(2),
        code_block(["npm run preview"]),
        sp(2),
        Paragraph("You will see:", styles["body"]),
        sp(2),
        code_block(["  ->  Local:   http://localhost:4173/"]),
        sp(4),
        Paragraph("Now open <b>Chrome</b> and go to:", styles["body"]),
        sp(2),
        code_block(["http://localhost:4173"]),
        sp(2),
        Paragraph("The KinRook kiosk screen will appear.", styles["note"]),
        sp(4),
        Paragraph("Important: keep the Command Prompt window open while "
                  "using the app. Closing it stops the app.", styles["warn"]),
    ]),
    sp(8), HR(), sp(4),
]

# ── STEP 6: Import family data ─────────────────────────────────────────────────
story += [
    KeepTogether([
        section_header("Step 6  —  Import Your Family Data", ""),
        sp(6),
        Paragraph("This moves your family members, chores, points, and "
                  "events from the old computer to this one.", styles["body"]),
        sp(4),
        numbered_steps([
            "Open KinRook at  <b>http://localhost:4173</b>.",
            "Click the <b>lock icon</b>  (top-right corner).",
            "You will be asked to create a new PIN — enter  <b>0000</b>  "
            "(four zeros) or choose your own 4-digit code.",
            "Scroll down in Family Settings to  <b>Backup &amp; Transfer</b>.",
            'Click  <b>"Import from backup"</b>.',
            "Select the <b>.json file</b> you exported from the original computer.",
            "The app will reload with all your data restored.",
        ]),
        sp(4),
        Paragraph("Note: your parent PIN is not saved in the export file — "
                  "you set a fresh one above.", styles["note"]),
    ]),
    sp(8), HR(), sp(4),
]

# ── STEP 7: Install as PWA ─────────────────────────────────────────────────────
story += [
    KeepTogether([
        section_header("Step 7  —  Install as a Full-Screen Kiosk App  (recommended)", ""),
        sp(6),
        Paragraph("Installing KinRook as a PWA (Progressive Web App) gives it "
                  "its own icon, hides the browser bar, and opens in landscape "
                  "full-screen — perfect for a wall-mounted or counter tablet.",
                  styles["body"]),
        sp(4),
        numbered_steps([
            "Open KinRook at  <b>http://localhost:4173</b>  in Chrome.",
            "Look for the  <b>install icon</b>  (a circle with a plus: +) "
            "on the right side of the address bar.",
            'Click it and choose  <b>"Install"</b>.',
            "KinRook opens as its own app — full-screen, landscape, no browser bars.",
            "Right-click the taskbar icon → <b>Pin to taskbar</b> for easy access.",
        ]),
    ]),
    sp(8), HR(), sp(4),
]

# ── STEP 8: Auto-start bat file ───────────────────────────────────────────────
story += [
    KeepTogether([
        section_header("Step 8  —  Auto-Start Shortcut  (optional)", ""),
        sp(6),
        Paragraph("Instead of opening a Command Prompt every time, create a "
                  "double-click batch file:", styles["body"]),
        sp(4),
        numbered_steps([
            "Open Notepad.",
            "Paste these two lines (adjust the path if your folder is elsewhere):",
        ]),
        sp(2),
        code_block([
            'cd /d "C:\\KinRook\\FamCal"',
            "npm run preview",
        ]),
        sp(2),
        numbered_steps([
            "Save the file as  <b>StartKinRook.bat</b>  — put it on your Desktop.",
            "Double-click  <b>StartKinRook.bat</b>  to launch the app server.",
            "Then click your KinRook PWA icon (or open  http://localhost:4173  in Chrome).",
        ]),
        sp(4),
        Paragraph("To auto-start on Windows login: open Task Scheduler → "
                  "Create Basic Task → Trigger: At log on → "
                  "Action: Start a program → browse to StartKinRook.bat.",
                  styles["note"]),
    ]),
    sp(8), HR(), sp(4),
]

# ── QUICK REFERENCE CARD ──────────────────────────────────────────────────────
story += [
    section_header("Quick Reference Card", ""),
    sp(8),
    Paragraph("Commands  (run inside the FamCal folder)", styles["h2"]),
    sp(4),
    ref_table([
        ("First-time setup",     "npm install"),
        ("Rebuild the app",      "npm run build"),
        ("START THE APP",        "npm run preview"),
        ("App URL in browser",   "http://localhost:4173"),
    ], col_widths=[2.2*inch, 4.3*inch]),
    sp(10),
    Paragraph("Key settings", styles["h2"]),
    sp(4),
    ref_table([
        ("Parent PIN",           "0000  (four zeros)"),
        ("Port",                 "4173"),
        ("Suggested folder",     "C:\\KinRook\\FamCal"),
        ("Auto-start file",      "StartKinRook.bat  (on Desktop)"),
    ], col_widths=[2.2*inch, 4.3*inch]),
    sp(8), HR(), sp(4),
]

# ── TROUBLESHOOTING ───────────────────────────────────────────────────────────
story += [
    section_header("Troubleshooting", ""),
    sp(6),
]

issues = [
    ('"npm is not recognized"',
     "Node.js isn't installed, or the Surface needs a restart after installing it."),
    ("Page won't load / 'site can't be reached'",
     "The npm run preview command isn't running. Re-open the Command Prompt "
     "in the FamCal folder and run it again."),
    ("App loads but family data is missing",
     "Use the Export/Import steps (Step 6) to transfer your data."),
    ("App looks zoomed in or cut off on the Surface screen",
     "Inside the app: lock icon -> Family Settings -> Display -> "
     "adjust Zoom level. Try 80% or 90%."),
    ("Calendar events missing after transfer",
     "Google Calendar tokens are not included in the export for security. "
     "Go to Family Settings -> Calendars and reconnect Google Calendar."),
    ("Surface goes to sleep / screen turns off",
     "Go to Windows Settings -> System -> Power & Sleep and set "
     '"Screen" and "Sleep" to Never while plugged in.'),
]

for problem, fix in issues:
    story += [
        Paragraph(f"<b>{problem}</b>", styles["body"]),
        Paragraph(f"-> {fix}", styles["note"]),
        sp(4),
    ]

story += [HR(), sp(4)]

# ── FOOTER NOTE ───────────────────────────────────────────────────────────────
story += [
    Paragraph("Privacy note: all family data stays on this device only — "
              "nothing is sent to any server. The app works fully offline once loaded.",
              styles["note"]),
    sp(4),
    Paragraph("KinRook — Family Kiosk App", ParagraphStyle(
        "footer", parent=base["Normal"],
        fontSize=8, textColor=MUTED, alignment=TA_CENTER)),
]

# ── Generate PDF ───────────────────────────────────────────────────────────────
doc = SimpleDocTemplate(
    OUTPUT,
    pagesize=letter,
    leftMargin=0.75*inch, rightMargin=0.75*inch,
    topMargin=0.75*inch,  bottomMargin=0.75*inch,
    title="KinRook — Transfer to Surface Pro 6",
    author="KinRook Setup",
)

# Page background
def bg(canvas, doc):
    canvas.saveState()
    canvas.setFillColor(colors.HexColor("#0f172a"))
    canvas.rect(0, 0, letter[0], letter[1], fill=1, stroke=0)
    # Page number
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(MUTED)
    canvas.drawCentredString(letter[0]/2, 0.4*inch, f"Page {doc.page}")
    canvas.restoreState()

doc.build(story, onFirstPage=bg, onLaterPages=bg)
print(f"PDF written to: {OUTPUT}")
