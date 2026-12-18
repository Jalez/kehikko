import {
  Activity,
  BookOpen,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleStop,
  Code,
  Columns2,
  Compass,
  Copy,
  Download,
  ExternalLink,
  Eye,
  File,
  FileDown,
  FileText,
  Folder,
  GitCommitHorizontal,
  History,
  Image,
  LayoutList,
  Link,
  List,
  ListTree,
  Maximize,
  Monitor,
  MonitorPlay,
  PanelLeft,
  Pencil,
  Play,
  Presentation,
  Printer,
  RefreshCw,
  RotateCcw,
  Rows3,
  Save,
  ScrollText,
  Search,
  Settings,
  Square,
  Terminal,
  Trash2,
  Undo2,
  Upload,
  WrapText,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import type { HeaderMenu } from 'kehikot-module-protocol'

/* ------------------------------------------------------------------ *
 * Icons
 * ------------------------------------------------------------------ */

/**
 * The icon names a module's item can use, and what each draws.
 *
 * A fixed table, and the only way a module's `icon` reaches the screen: the
 * name is a key looked up here and never a path, a URL, a class or markup. A
 * `Map`, because the key is a stranger's string and a `Map` has no prototype
 * for `constructor` to find. The names are lucide's own (kebab-case), so a
 * module author can look one up; a name that is not here draws no icon, and
 * says nothing — a newer host may know it.
 */
export const HEADER_ICONS: ReadonlyMap<string, LucideIcon> = new Map<string, LucideIcon>([
  ['activity', Activity],
  ['book-open', BookOpen],
  ['bot', Bot],
  ['check', Check],
  ['circle-stop', CircleStop],
  ['code', Code],
  ['columns-2', Columns2],
  ['compass', Compass],
  ['copy', Copy],
  ['download', Download],
  ['external-link', ExternalLink],
  ['eye', Eye],
  ['file', File],
  ['file-down', FileDown],
  ['file-text', FileText],
  ['folder', Folder],
  ['git-commit-horizontal', GitCommitHorizontal],
  ['history', History],
  ['image', Image],
  ['layout-list', LayoutList],
  ['link', Link],
  ['list', List],
  ['list-tree', ListTree],
  ['maximize', Maximize],
  ['monitor', Monitor],
  ['monitor-play', MonitorPlay],
  ['panel-left', PanelLeft],
  ['pencil', Pencil],
  ['play', Play],
  ['presentation', Presentation],
  ['printer', Printer],
  ['refresh-cw', RefreshCw],
  ['rotate-ccw', RotateCcw],
  ['rows-3', Rows3],
  ['save', Save],
  ['scroll-text', ScrollText],
  ['search', Search],
  ['settings', Settings],
  ['square', Square],
  ['terminal', Terminal],
  ['trash-2', Trash2],
  ['upload', Upload],
  ['wrap-text', WrapText],
  ['zap', Zap],
  /* The protocol's own vocabulary (`HEADER_ICONS` in the package, 1.6.0): the
     names a module may count on for a pinned run. Its spelling for a few is not
     lucide's, so they are keys of their own beside lucide's. */
  ['x', X],
  ['chevron-left', ChevronLeft],
  ['chevron-right', ChevronRight],
  ['undo-2', Undo2],
  ['undo', Undo2],
  ['stop', Square],
  ['refresh', RefreshCw],
  ['external', ExternalLink],
])

export function ItemIcon({ name }: { name: string | undefined }) {
  const Drawn = name === undefined ? undefined : HEADER_ICONS.get(name)
  return Drawn ? <Drawn className="text-muted-foreground size-3.5" data-icon={name} /> : null
}

export const TRIGGER_ICONS: Record<HeaderMenu, LucideIcon> = { view: Eye, go: Compass, run: Play }
