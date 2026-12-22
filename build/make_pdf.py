"""Generate KinRook Surface Pro Transfer Guide PDF."""

from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import inch
from reportlab.lib import colors
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle,
    HRFlowable, KeepTogether
)
from reportlab.lib.enums import TA_LEFT, TA_CENTER

OUT = r"C:\KinRook\release\KinRook-Transfer-Guide.pdf"

# ── Colours ──────────────────────────────────────────────────────────────────
DARK    = colors.HexColor("#181e2c")
ACCENT  = colors.HexColor("#e0641e")
SURFACE = colors.HexColor("#232a3b")
MUTED   = colors.HexColor("#6b7280")
WHITE   = colors.white
LIGHT   = colors.HexColor("#f3f4f6")
GREEN   = colors.HexColor("#22c55e")
RED     = colors.HexColor("#ef4444")

# ── Styles ────────────────────────────────────────────────────────────────────
def make_styles():
    base = getSampleStyleSheet()

    def s(name, **kw):
        return ParagraphStyle(name, parent=base["Normal"], **kw)

    return {
        "title":   s("title",   fontSize=28, leading=34, textColor=WHITE,
                     fontName="Helvetica-Bold", alignment=TA_CENTER, spaceAfter=4),
        "sub":     s("sub",     fontSize=13, leading=18, textColor=ACCENT,
                     fontName="Helvetica-Bold", alignment=TA_CENTER, spaceAfter=2),
        "tagline": s("tagline", fontSize=10, leading=14, textColor=MUTED,
                     alignment=TA_CENTER, spaceAfter=0),
        "h2":      s("h2",      fontSize=14, leading=18, textColor=ACCENT,
                     fontName="Helvetica-Bold", spaceBefore=14, spaceAfter=4),
        "h3":      s("h3",      fontSize=11, leading=15, textColor=WHITE,
                     fontName="Helvetica-Bold", spaceBefore=8, spaceAfter=3),
        "body":    s("body",    fontSize=10, leading=15, textColor=LIGHT,
                     spaceBefore=2, spaceAfter=2),
        "note":    s("note",    fontSize=9,  leading=13, textColor=MUTED,
                     leftIndent=12, spaceBefore=2, spaceAfter=4),
        "code":    s("code",    fontSize=9,  leading=14,
                     fontName="Courier-Bold", textColor=ACCENT,
                     backColor=SURFACE, leftIndent=12, rightIndent=12,
                     spaceBefore=4, spaceAfter=4,
                     borderPadding=(5, 8, 5, 8)),
        "bullet":  s("bullet",  fontSize=10, leading=15, textColor=LIGHT,
                     leftIndent=18, bulletIndent=6, spaceBefore=1),
        "check":   s("check",   fontSize=10, leading=15, textColor=GREEN,
                     leftIndent=18, bulletIndent=6, spaceBefore=1),
        "warn":    s("warn",    fontSize=9,  leading=13, textColor=ACCENT,
                     leftIndent=12, spaceBefore=4, spaceAfter=4),
        "tip":     s("tip",     fontSize=9,  leading=13, textColor=GREEN,
                     leftIndent=12, spaceBefore=4, spaceAfter=4),
    }


def hr(styles):
    return HRFlowable(width="100%", thickness=1, color=SURFACE, spaceAfter=6)


def section_header(title, styles):
    """Accent line + bold heading."""
    return [
        HRFlowable(width="100%", thickness=2, color=ACCENT, spaceBefore=10, spaceAfter=4),
        Paragraph(title, styles["h2"]),
    ]


def step_table(steps, styles):
    """Numbered step table with dark background."""
    data = []
    for i, (heading, detail) in enumerate(steps, 1):
        num  = Paragraph(f"<b>{i}</b>", ParagraphStyle(
            "n", parent=styles["body"], textColor=ACCENT, fontSize=12, alignment=TA_CENTER))
        body = Paragraph(f"<b>{heading}</b><br/><font size='9' color='#9ca3af'>{detail}</font>",
                         styles["body"])
        data.append([num, body])

    t = Table(data, colWidths=[0.45*inch, 5.8*inch])
    t.setStyle(TableStyle([
        ("BACKGROUND",  (0, 0), (-1, -1), SURFACE),
        ("ROWBACKGROUNDS", (0, 0), (-1, -1), [SURFACE, colors.HexColor("#1e2636")]),
        ("VALIGN",      (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING",  (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
        ("TOPPADDING",   (0, 0), (-1, -1), 7),
        ("BOTTOMPADDING",(0, 0), (-1, -1), 7),
        ("LINEBELOW",   (0, 0), (-1, -2), 0.5, colors.HexColor("#2d3748")),
        ("ROUNDEDCORNERS", [4]),
    ]))
    return t


def quick_ref_table(rows, styles):
    """Two-column quick reference."""
    data = [[Paragraph(f"<b>{k}</b>", styles["body"]),
             Paragraph(f"<font name='Courier-Bold' color='#e0641e'>{v}</font>",
                       styles["body"])]
            for k, v in rows]
    t = Table(data, colWidths=[2.5*inch, 3.75*inch])
    t.setStyle(TableStyle([
        ("BACKGROUND",     (0, 0), (-1,  0), ACCENT),
        ("TEXTCOLOR",      (0, 0), (-1,  0), WHITE),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [SURFACE, colors.HexColor("#1e2636")]),
        ("VALIGN",         (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING",    (0, 0), (-1, -1), 10),
        ("RIGHTPADDING",   (0, 0), (-1, -1), 10),
        ("TOPPADDING",     (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING",  (0, 0), (-1, -1), 6),
        ("LINEBELOW",      (0, 0), (-1, -2), 0.5, colors.HexColor("#2d3748")),
    ]))
    return t


def trouble_table(rows, styles):
    """Problem / solution trouble rows."""
    data = []
    for prob, sol in rows:
        data.append([
            Paragraph(prob, ParagraphStyle("p", parent=styles["body"], textColor=RED,   fontSize=9)),
            Paragraph(sol,  ParagraphStyle("s", parent=styles["body"], textColor=LIGHT, fontSize=9)),
        ])
    t = Table(data, colWidths=[2.5*inch, 3.75*inch])
    t.setStyle(TableStyle([
        ("BACKGROUND",     (0, 0), (-1, -1), SURFACE),
        ("ROWBACKGROUNDS", (0, 0), (-1, -1), [SURFACE, colors.HexColor("#1e2636")]),
        ("VALIGN",         (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING",    (0, 0), (-1, -1), 10),
        ("RIGHTPADDING",   (0, 0), (-1, -1), 10),
        ("TOPPADDING",     (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING",  (0, 0), (-1, -1), 6),
        ("LINEBELOW",      (0, 0), (-1, -2), 0.5, colors.HexColor("#2d3748")),
    ]))
    return t


# ── Build document ────────────────────────────────────────────────────────────

def build():
    doc = SimpleDocTemplate(
        OUT,
        pagesize=letter,
        leftMargin=0.75*inch, rightMargin=0.75*inch,
        topMargin=0.65*inch,  bottomMargin=0.65*inch,
        title="KinRook — Surface Pro Transfer Guide",
        author="KinRook",
    )

    S = make_styles()
    story = []

    # ── Cover block ───────────────────────────────────────────────────────────
    cover_data = [[
        Paragraph("KinRook", S["title"]),
        Paragraph("Transfer Guide — Surface Pro 6  |  Windows 11", S["sub"]),
        Paragraph("Move the family kiosk app from your current PC to the Surface Pro.\n"
                  "No programming required.", S["tagline"]),
    ]]
    cover = Table(cover_data, colWidths=[6.5*inch])
    cover.setStyle(TableStyle([
        ("BACKGROUND",   (0, 0), (-1, -1), DARK),
        ("LEFTPADDING",  (0, 0), (-1, -1), 20),
        ("RIGHTPADDING", (0, 0), (-1, -1), 20),
        ("TOPPADDING",   (0, 0), (-1, -1), 22),
        ("BOTTOMPADDING",(0, 0), (-1, -1), 22),
        ("ROUNDEDCORNERS", [8]),
    ]))
    story += [cover, Spacer(1, 16)]

    # ── What you have ─────────────────────────────────────────────────────────
    story += section_header("What You Have", S)
    story.append(Paragraph(
        "The build process created one file:", S["body"]))
    story.append(Spacer(1, 4))
    story.append(quick_ref_table([
        ["File", "KinRook-Windows.zip  (~140 MB)"],
        ["Location", r"C:\KinRook\release" + "\\"],
        ["Contents", "KinRook.exe + all Chromium runtime files"],
        ["Requires install?", "No — unzip and double-click"],
    ], S))
    story.append(Spacer(1, 6))
    story.append(Paragraph(
        "The ZIP contains a self-contained Electron app. It bundles its own Chromium browser "
        "and Node.js runtime — nothing needs to be installed on the Surface Pro first.", S["note"]))

    # ── Step-by-step ─────────────────────────────────────────────────────────
    story += section_header("Step-by-Step Transfer", S)

    story += [KeepTogether([
        Paragraph("PART A — Export your family data (do this FIRST on this computer)", S["h3"]),
        step_table([
            ("Open KinRook on this computer",
             r"Run  npm run preview  in C:\KinRook,  then open Chrome at  http://localhost:4173"),
            ("Unlock parent settings",
             "Tap the lock icon (top right) and enter PIN:  0000"),
            ("Export family data",
             "Scroll to Backup & Transfer  >  Export family data  — a .json file downloads"),
            ("Save the file somewhere accessible",
             "Copy it to a USB drive, email it to yourself, or save to OneDrive/Google Drive"),
        ], S),
        Spacer(1, 4),
        Paragraph("Note: your parent PIN is not included in the export. You will set a new PIN on the Surface Pro.", S["note"]),
    ])]

    story.append(Spacer(1, 8))

    story += [KeepTogether([
        Paragraph("PART B — Copy the app to the Surface Pro", S["h3"]),
        step_table([
            ("Copy KinRook-Windows.zip to a USB drive",
             r"File is at  C:\KinRook\release\KinRook-Windows.zip"),
            ("Plug the USB into the Surface Pro",
             "Open File Explorer on the Surface Pro"),
            ("Unzip the file",
             r"Right-click KinRook-Windows.zip  >  Extract All  >  choose  C:\KinRook\  as the destination"),
            ("Confirm the folder structure",
             r"You should see  C:\KinRook\KinRook.exe  plus many .pak, .dll, and .dat files alongside it"),
        ], S),
    ])]

    story.append(Spacer(1, 8))

    story += [KeepTogether([
        Paragraph("PART C — Run KinRook on the Surface Pro", S["h3"]),
        step_table([
            ("Double-click KinRook.exe",
             r"Navigate to  C:\KinRook\  and double-click  KinRook.exe"),
            ("Allow the app if prompted by Windows Defender",
             'Click  "More info"  then  "Run anyway"  — this appears only the first time'),
            ("The app opens fullscreen",
             "KinRook loads automatically in landscape fullscreen mode — no browser needed"),
            ("Import your family data",
             "Tap the lock icon  >  enter any 4-digit PIN (this becomes your new PIN)  >  Backup & Transfer  >  Import from backup  >  select the .json file"),
            ("Verify everything transferred",
             "Check that your family members, chores, rewards, and events all appear correctly"),
        ], S),
        Spacer(1, 4),
        Paragraph(
            "Touch tip: The Surface Pro's touchscreen works natively — "
            "tap child cards, chores, and rewards just like you would on a tablet.", S["tip"]),
    ])]

    story.append(Spacer(1, 8))

    story += [KeepTogether([
        Paragraph("PART D — Optional polish", S["h3"]),
        step_table([
            ("Create a desktop shortcut",
             r"Right-click KinRook.exe  >  Send to  >  Desktop (create shortcut)"),
            ("Pin to taskbar",
             "Right-click the taskbar icon while KinRook is running  >  Pin to taskbar"),
            ("Auto-start on login",
             r"Press  Win+R  >  type  shell:startup  >  copy a shortcut to KinRook.exe into that folder"),
            ("Keep screen on (recommended for kiosk use)",
             "Settings  >  System  >  Power & Sleep  >  Screen: set both dropdowns to  Never"),
            ("Adjust zoom if text looks too small or large",
             "Inside KinRook: lock icon  >  Family Settings  >  Display  >  Zoom  (try 80% or 90%)"),
        ], S),
    ])]

    # ── Quick reference ───────────────────────────────────────────────────────
    story += section_header("Quick Reference", S)
    story.append(quick_ref_table([
        ["Executable",     r"C:\KinRook\KinRook.exe"],
        ["Default PIN",    "0000  (change this after importing data)"],
        ["Exit fullscreen","Press  Esc  or  F11"],
        ["Quit the app",   "Alt+F4  or  close from taskbar"],
        ["Data location",  "Stored in Chrome/Electron IndexedDB (this PC only)"],
        ["Re-export data", "Lock icon  >  Backup & Transfer  >  Export family data"],
    ], S))

    # ── Troubleshooting ───────────────────────────────────────────────────────
    story += section_header("Troubleshooting", S)
    story.append(trouble_table([
        ('"Windows protected your PC" warning',
         'Click "More info" then "Run anyway". This is normal for unsigned apps downloaded from outside the Microsoft Store.'),
        ("App opens but is blank / black screen",
         r"The app now shows an error message naming the cause instead of a blank screen. If you still see nothing, check your antivirus quarantine for KinRook files - unsigned apps are sometimes flagged by mistake - and restore any it removed."),
        ("Family data missing after launch",
         "You need to import the .json backup file. Lock icon > Backup & Transfer > Import from backup."),
        ("App looks zoomed in or cut off",
         "Lock icon > Family Settings > Display > Zoom. Try 80% or 90% for the Surface Pro 6 screen."),
        ("Touch not responding",
         "The Surface Pro touchscreen works via pointer events which Electron supports natively. Try restarting the app."),
        ("Calendar events missing",
         "Google Calendar tokens are not included in the export for security. Reconnect via Family Settings > Calendars."),
        ("Need to run a second instance",
         "Only one instance should run at a time. Close the existing window first (Alt+F4)."),
    ], S))

    # ── Notes ─────────────────────────────────────────────────────────────────
    story += section_header("Notes", S)
    note_rows = [
        ("Privacy",        "All family data is stored only on the Surface Pro — nothing is sent to any server."),
        ("Offline use",    "KinRook works completely offline once loaded. Internet is only needed for Google/iCal sync."),
        ("Multiple PCs",   "You can run KinRook on as many computers as you like. Use Export/Import to keep data in sync."),
        ("App updates",    "To update the app, rebuild on the development PC and repeat the transfer process."),
    ]
    t = Table(
        [[Paragraph(f"<b>{k}</b>", S["body"]), Paragraph(v, S["note"])]
         for k, v in note_rows],
        colWidths=[1.2*inch, 5.3*inch],
    )
    t.setStyle(TableStyle([
        ("BACKGROUND",     (0, 0), (-1, -1), SURFACE),
        ("ROWBACKGROUNDS", (0, 0), (-1, -1), [SURFACE, colors.HexColor("#1e2636")]),
        ("VALIGN",         (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING",    (0, 0), (-1, -1), 10),
        ("RIGHTPADDING",   (0, 0), (-1, -1), 10),
        ("TOPPADDING",     (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING",  (0, 0), (-1, -1), 6),
        ("LINEBELOW",      (0, 0), (-1, -2), 0.5, colors.HexColor("#2d3748")),
    ]))
    story.append(t)

    # ── Footer note ───────────────────────────────────────────────────────────
    story.append(Spacer(1, 16))
    story.append(HRFlowable(width="100%", thickness=1, color=ACCENT, spaceAfter=8))
    story.append(Paragraph(
        "KinRook Family Kiosk — built with React, Vite, and Electron  |  "
        "Transfer guide generated automatically", S["tagline"]))

    # ── Page background callback ──────────────────────────────────────────────
    def page_bg(canvas, doc):
        canvas.saveState()
        canvas.setFillColor(colors.HexColor("#0f1117"))
        canvas.rect(0, 0, letter[0], letter[1], fill=1, stroke=0)
        # Subtle footer
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(MUTED)
        canvas.drawCentredString(letter[0]/2, 0.35*inch,
            f"KinRook Transfer Guide  |  Page {doc.page}")
        canvas.restoreState()

    doc.build(story, onFirstPage=page_bg, onLaterPages=page_bg)
    print(f"PDF written to: {OUT}")


if __name__ == "__main__":
    build()
