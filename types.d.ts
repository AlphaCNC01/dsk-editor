// Types of what travels between the modules, for the editor's and
// `node tools/typecheck.js` checks. Not loaded by the app; the code stays
// plain JavaScript without a build. Used in JSDoc: /** @param {Params} p */

/** A contour's vertex; `bulge` is the arc to the next one (DXF: tan(angle / 4), + is CCW). */
interface Vertex { x: number; y: number; bulge: number }
type Contour = Vertex[];
interface Point { x: number; y: number }
interface Node2 extends Point { dir: Point; [extra: string]: any }

/** The form row (or fixed part) a contour was drawn for. */
interface Source { key: string; index?: number }

/** One drawn contour: what every element returns and everything else reads. */
interface Entry {
  contour: Contour;
  layer: string;
  source?: Source;
  closed?: boolean;
  entryDir?: Point;
  ramp?: any;
  dip?: any;
}

interface Machining {
  side?: 'top' | 'bottom';
  depth?: number | 'none' | 'through';
  depthAnchor?: 'top' | 'bottom' | 'center';
  millType?: string;
  entry?: string;
  tool?: string;
  order?: number;
  stages?: number;
  startDepth?: number;
  startAtMinXY?: boolean;
}

/** An element placed on the tabletop. In a project insets may be null (the
 *  default place); in Params they are always numbers. */
interface Instance {
  type?: string;
  anchor?: string;
  insetX?: number | null;
  insetY?: number | null;
  rotation?: number;
  mirror?: string;
  cableTarget?: string;
  dimensionsOn?: boolean;
  [param: string]: any;
}

/** A project as entered: the form's fields as text, the lists as typed. */
interface ProjectState { values: Record<string, any>; instances: Record<string, Instance[]> }

/** Resolved parameters (Project.params): what drawings are made from. */
interface Params {
  W: number; H: number; thickness: number;
  rTop: number; rBottom: number; rNotch: number;
  tabletopShape: string;
  notchOn: boolean; notchH: number; notchBottom: number; notchTop: number; notchShift: number;
  underframeType: string; underframeInsetH: number; underframeInsetV: number; underframeShift: number;
  cornerFrameLayout: string; cornerFrameInsetFront: number; cornerFrameShift: number;
  dimensionsOn: boolean;
  cornerCut: { side: string; w: number; d: number } | null;
  trapCut: { w: number; d: number; r: number } | null;
  /** the lists, by key (Placement.keys()) */
  [list: string]: any;
}

/** A registered element (Elements.register). */
interface ElementDef {
  id: string;
  buildContours(p: Params): Entry[];
  paramsKey?: string;
  VARIANTS?: Record<string, any>;
  defaultVariant?: string;
  params?: any[];
  pocketLayers?: string[];
  [own: string]: any;
}

/** What a layout check found. */
interface Issue { level: 'error' | 'warning'; code: string; message: string; sources: Source[]; at: Point | null }

/** One movement of a program (see gcode-toolpath.js). */
interface Move {
  t: 'rapid' | 'line' | 'arc';
  x?: number; y?: number; z?: number;
  i?: number; j?: number; cw?: boolean;
  f?: number; air?: boolean;
}

// vendor/, loaded as globals
declare const ClipperLib: any;
declare const CavalierContours: any;
declare const Decimal: any;
