import {
  Code2,
  Download,
  FileInput,
  FilePlus2,
  FolderOpen,
  Hammer,
  Image,
  type LucideIcon,
  Printer,
  Save,
  SaveAll,
  Scissors,
  Upload,
} from "lucide-react";
import { useMemo } from "react";
import { useController } from "@/app/controller";
import { chooseImportFile } from "@/app/import";
import { lookupPiece } from "@/app/library-source";
import { useEditor } from "@/app/store";
import { layoutStats } from "@/core/layout/stats";
import { ControllerLink } from "@/ui/ControllerUi";
import { formatLength } from "@/ui/format";
import { UnderlayList } from "./UnderlayList";

/**
 * The document: opening one, writing it back, and taking parts of it elsewhere.
 *
 * Grouped as making and keeping a plan, then carrying lists out of it, because
 * those are two different errands - one is about this file, the other about the
 * shop or the controller.
 */
export function FilePanel() {
  const layout = useEditor((state) => state.layout);
  const documentName = useEditor((state) => state.documentName);
  const dirty = useEditor((state) => state.dirty);
  const newLayout = useEditor((state) => state.newLayout);
  const openLayout = useEditor((state) => state.openLayout);
  const saveLayout = useEditor((state) => state.saveLayout);
  const importInventory = useEditor((state) => state.importInventory);
  const exportPartsList = useEditor((state) => state.exportPartsList);
  const exportAddressList = useEditor((state) => state.exportAddressList);
  const exportDrawing = useEditor((state) => state.exportDrawing);

  const onPi = useController((state) => state.connected);
  const stellwerk = useController((state) => state.stellwerk);

  const stats = useMemo(() => layoutStats(layout, lookupPiece), [layout]);
  const empty = stats.pieces === 0;
  const nothing = empty && layout.underlays.length === 0;

  return (
    <div className="flex flex-col gap-4 px-4 py-3">
      <section>
        <p className="truncate text-xs font-medium text-slate-700" title={documentName}>
          {documentName}
        </p>
        <p className="mt-0.5 text-[11px] text-slate-400">
          {onPi
            ? dirty
              ? "Changes are on their way to the Pi"
              : "Saved on the Pi"
            : dirty
              ? "Changed since it was last written"
              : "Written to file"}{" "}
          · {formatLength(stats.trackLengthMm)} of track
        </p>
      </section>

      <section className="flex flex-col gap-1">
        <Action
          icon={FilePlus2}
          label="New layout"
          // The one button here that loses work, so it is the one that asks.
          onClick={() => {
            const proceed = onPi
              ? nothing || confirm("Start a new, empty plan? The Pi keeps a backup of this one.")
              : !dirty || confirm("Start a new layout? The unsaved changes go with it.");
            if (proceed) newLayout();
          }}
        />
        <Action
          icon={FolderOpen}
          label="Open a layout"
          hint="⌘O"
          onClick={() => void openLayout()}
        />
        <Action icon={Save} label="Save" hint="⌘S" onClick={() => void saveLayout()} />
        <Action
          icon={SaveAll}
          label="Save as a copy"
          hint="⇧⌘S"
          onClick={() => void saveLayout({ saveAs: true })}
        />
        <Action
          icon={FileInput}
          label="Import from another program"
          onClick={() => void chooseImportFile()}
        />
      </section>

      <UnderlayList />

      <section className="flex flex-col gap-1">
        <h3 className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          Lists
        </h3>
        <Action
          icon={Upload}
          label="Import a stock list"
          hint="CSV"
          onClick={() => void importInventory()}
        />
        <Action
          icon={Download}
          label="Export the parts list"
          hint="CSV"
          disabled={empty}
          onClick={exportPartsList}
        />
        <Action
          icon={Download}
          label="Export the address list"
          hint="CSV"
          disabled={empty}
          onClick={exportAddressList}
        />
      </section>

      <section className="flex flex-col gap-1">
        <h3 className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          The plan itself
        </h3>
        <Action
          icon={Printer}
          label="Building template"
          hint="PDF"
          disabled={empty}
          onClick={() => void exportDrawing("pdf")}
        />
        <Action
          icon={Image}
          label="Picture of the plan"
          hint="PNG"
          disabled={empty}
          onClick={() => void exportDrawing("png")}
        />
        <Action
          icon={Scissors}
          label="Baseboard for cutting"
          hint="DXF"
          disabled={empty}
          onClick={() => void exportDrawing("dxf")}
        />
        <Action
          icon={Code2}
          label="Embed for a site or forum"
          hint="HTML"
          disabled={empty}
          onClick={() => void exportDrawing("embed")}
        />
        <p className="mt-0.5 text-[11px] leading-snug text-slate-400">
          The template prints at full size across A4. Every sheet carries a 100 mm bar — measure it
          before you cut anything.
        </p>
      </section>

      {stellwerk && (
        <section className="flex flex-col gap-1">
          <h3 className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            Stellwerk
          </h3>
          <Action
            icon={Hammer}
            label="Build the control panel"
            link={{ modul: "stellwerk", pfad: "Stelltisch-Editor.html" }}
          />
        </section>
      )}

      <p className="text-[11px] leading-snug text-slate-400">
        Layouts save as a single <code className="font-mono">.omrp</code> file, which is a zip
        holding the plan and anything that travels with it.
      </p>
    </div>
  );
}

function Action({
  icon: Icon,
  label,
  hint,
  onClick,
  link,
  disabled,
}: {
  icon: LucideIcon;
  label: string;
  hint?: string;
  onClick?: () => void;
  /** A page of another module, opened once the plan is written. */
  link?: { modul: string; pfad: string };
  disabled?: boolean;
}) {
  const className =
    "flex items-center gap-2.5 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-600 transition hover:border-sky-300 hover:bg-sky-50 disabled:pointer-events-none disabled:opacity-40 pointer-coarse:py-3 pointer-coarse:text-sm";
  const content = (
    <>
      <Icon size={14} className="shrink-0 text-slate-400" />
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
      {hint && <span className="shrink-0 font-mono text-[10px] text-slate-400">{hint}</span>}
    </>
  );

  if (link) {
    return (
      <ControllerLink {...link} className={className}>
        {content}
      </ControllerLink>
    );
  }

  return (
    <button type="button" onClick={onClick} disabled={disabled} className={className}>
      {content}
    </button>
  );
}
