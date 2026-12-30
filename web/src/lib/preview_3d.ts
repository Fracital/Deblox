/**
 * Zero-dependency WebGL1 Interactive 3D Catalog-Item Turntable Preview (strict TypeScript)
 * with graceful 2D <canvas> fallback.
 *
 * Supports stylized 3D geometry for:
 *  - Hats (Crown, Valkyrie, Dominus/Hood, Fedora/Top Hat, Wizard, Helmet, Cap)
 *  - Accessories (Wings, Cape, Glasses/Visor, Headphones, Halo, Shoulder/Neck)
 *  - Gear (Sword/Blade, Staff/Wand, Blaster, Shield)
 *  - Heads & Faces (Sculpted Roblox Head on pedestal)
 *  - Bundles & Clothing (Miniature R15 figure / display mannequin)
 */

import {
  createInteractiveStage,
  hashColorCss,
  hashColorRgb,
  mixRgb,
  parseColorToRgb,
  shadeRgb,
} from './avatar_3d';
import type { PartDrawCall, RenderMode, RgbColor } from './avatar_3d';
import { getDebloxConfig } from './deblox-config';
import { wispFetch } from './wisp-fetch';

/* ============================================================================
 * Public Types
 * ========================================================================== */

export type ItemPreviewArchetype =
  | 'crown'
  | 'valkyrie'
  | 'dominus'
  | 'wizard'
  | 'fedora'
  | 'helmet'
  | 'wings'
  | 'cape'
  | 'glasses'
  | 'headphones'
  | 'halo'
  | 'sword'
  | 'staff'
  | 'blaster'
  | 'shield'
  | 'head'
  | 'bundle'
  | 'shirt'
  | 'pants'
  | 'accessory';

export interface ItemPreviewSpec {
  itemKey?: string;
  title?: string;
  name?: string;
  category?: string;
  subcategory?: string;
  itemType?: string;
  color?: string;
  accentColor?: string;
  isLimited?: boolean;
  assetId?: number;
  userId?: number;
  thumbUrl?: string;
}

export interface RobloxThumb3DVec3 {
  x: number;
  y: number;
  z: number;
}

export interface RobloxThumb3DManifest {
  camera?: {
    position?: RobloxThumb3DVec3;
    direction?: RobloxThumb3DVec3;
    fov?: number;
  };
  aabb?: {
    min?: RobloxThumb3DVec3;
    max?: RobloxThumb3DVec3;
  };
  mtl?: string;
  obj?: string;
  textures?: string[];
}

export interface ParsedObjMaterial {
  name: string;
  kd: RgbColor;
  mapKd: string;
}

export interface ParsedObjGroup {
  materialName: string;
  vertices: Float32Array; // interleaved pos(3), norm(3), uv(2)
  vertexCount: number;
}

export interface ParsedThumb3DAsset {
  manifest: RobloxThumb3DManifest;
  groups: ParsedObjGroup[];
  materials: Map<string, ParsedObjMaterial>;
  textures: Map<string, string>; // hash/name -> object URL or resolved URL
  objectUrls: string[];
  center: [number, number, number];
  radius: number;
}

export interface ItemPreview3DOptions {
  autoRotate?: boolean;
  initialMode?: RenderMode;
  showControls?: boolean;
  background?: string;
  onModeChange?: (mode: RenderMode) => void;
}

export interface ItemPreview3DHandle {
  update(item: ItemPreviewSpec, opts?: Partial<ItemPreview3DOptions>): void;
  setMode(mode: RenderMode): void;
  getMode(): RenderMode;
  setAutoRotate(enabled: boolean): void;
  resetCamera(): void;
  getArchetype(): ItemPreviewArchetype;
  isWebGLSupported(): boolean;
  dispose(): void;
}

/* ============================================================================
 * Archetype Classification & Color Resolution
 * ========================================================================== */

interface ResolvedItem {
  key: string;
  title: string;
  badge: string;
  archetype: ItemPreviewArchetype;
  primary: RgbColor;
  accent: RgbColor;
  primaryCss: string;
  accentCss: string;
  isLimited: boolean;
}

export function classifyItemArchetype(item: ItemPreviewSpec): ItemPreviewArchetype {
  const text = `${item.itemKey || ''} ${item.title || ''} ${item.name || ''} ${item.category || ''} ${item.subcategory || ''} ${item.itemType || ''}`.toLowerCase();

  if (/crown|tiara|diadem/.test(text)) return 'crown';
  if (/valk/.test(text)) return 'valkyrie';
  if (/dominus|cowl|hood/.test(text)) return 'dominus';
  if (/wizard|witch|mage|cone/.test(text)) return 'wizard';
  if (/fedora|tophat|top hat|bowler|cap|hat|beanie/.test(text)) return 'fedora';
  if (/helm|knight|visor helm/.test(text)) return 'helmet';
  if (/wing/.test(text)) return 'wings';
  if (/cape|cloak|scarf/.test(text)) return 'cape';
  if (/glass|shade|visor|goggle|monocle/.test(text)) return 'glasses';
  if (/headphone|earphone|headset/.test(text)) return 'headphones';
  if (/halo|aura|ring/.test(text)) return 'halo';
  if (/sword|blade|katana|dagger|saber|claymore/.test(text)) return 'sword';
  if (/staff|wand|scepter|rod/.test(text)) return 'staff';
  if (/blaster|gun|laser|cannon|launcher|ray/.test(text)) return 'blaster';
  if (/shield|buckler|aegis/.test(text)) return 'shield';
  if (/bundle|package|character|korblox|headless|avatar/.test(text)) return 'bundle';
  if (/head|face|smile|expression/.test(text)) return 'head';
  if (/shirt|hoodie|jacket|coat|vest|sweater|tee|tshirt|armor/.test(text)) return 'shirt';
  if (/pant|jean|short|trouser/.test(text)) return 'pants';
  if (/gear|tool|weapon/.test(text)) return 'sword';
  return 'accessory';
}

function archetypeBadge(arch: ItemPreviewArchetype, isLimited: boolean): string {
  const labels: Record<ItemPreviewArchetype, string> = {
    crown: 'Hat',
    valkyrie: 'Hat',
    dominus: 'Hat',
    wizard: 'Hat',
    fedora: 'Hat',
    helmet: 'Hat',
    wings: 'Back',
    cape: 'Back',
    glasses: 'Face',
    headphones: 'Accessory',
    halo: 'Accessory',
    sword: 'Gear',
    staff: 'Gear',
    blaster: 'Gear',
    shield: 'Gear',
    head: 'Head',
    bundle: 'Bundle',
    shirt: 'Clothing',
    pants: 'Clothing',
    accessory: 'Accessory',
  };
  return isLimited ? `${labels[arch]} · LTD` : labels[arch];
}

function resolveItem(item: ItemPreviewSpec): ResolvedItem {
  const key = String(item.itemKey || item.title || item.name || 'catalog-item').trim();
  const title = String(item.title || item.name || item.itemKey || 'Catalog Item').trim();
  const archetype = classifyItemArchetype(item);

  const primary = item.color ? parseColorToRgb(item.color) : hashColorRgb(key, 66, 48);
  const accent = item.accentColor
    ? parseColorToRgb(item.accentColor)
    : hashColorRgb(`${key}:accent`, 72, 60);
  const primaryCss = item.color || hashColorCss(key, 66, 48);
  const accentCss = item.accentColor || hashColorCss(`${key}:accent`, 72, 60);
  const isLimited = Boolean(item.isLimited);

  return {
    key,
    title,
    badge: archetypeBadge(archetype, isLimited),
    archetype,
    primary,
    accent,
    primaryCss,
    accentCss,
    isLimited,
  };
}

/* ============================================================================
 * 3D Turntable Geometry Builders per Archetype
 * ========================================================================== */

function buildItemDrawCalls(item: ResolvedItem, t: number): PartDrawCall[] {
  const calls: PartDrawCall[] = [];
  const bob = Math.sin(t * 2.0) * 0.06;
  const c = item.primary;
  const a = item.accent;
  const gold: RgbColor = [0.96, 0.78, 0.24];
  const silver: RgbColor = [0.82, 0.86, 0.92];
  const dark: RgbColor = [0.16, 0.18, 0.22];

  // Soft floor shadow disc
  calls.push({
    primitive: 'disc',
    pos: [0, 0.002, 0],
    scale: [1.55, 1, 1.55],
    color: [0.09, 0.11, 0.16],
    alpha: 0.22,
    mode: 1,
  });

  // Subtle studio turntable plinth for limited items or bundles/heads
  if (item.isLimited || item.archetype === 'bundle' || item.archetype === 'head') {
    calls.push({
      primitive: 'cylinder',
      pos: [0, 0.08, 0],
      scale: [2.1, 0.14, 2.1],
      color: item.isLimited ? [0.22, 0.24, 0.29] : [0.85, 0.88, 0.92],
      spec: 0.65,
      shininess: 64,
    });
    if (item.isLimited) {
      calls.push({
        primitive: 'torus',
        pos: [0, 0.14, 0],
        scale: [2.05, 0.35, 2.05],
        color: gold,
        spec: 0.85,
        shininess: 96,
      });
    }
  }

  const cy = 1.25 + bob;

  switch (item.archetype) {
    case 'crown': {
      calls.push({
        primitive: 'cylinder',
        pos: [0, cy - 0.12, 0],
        scale: [1.75, 0.45, 1.75],
        color: gold,
        spec: 0.82,
        shininess: 84,
      });
      calls.push({
        primitive: 'torus',
        pos: [0, cy - 0.32, 0],
        scale: [1.72, 0.55, 1.72],
        color: shadeRgb(gold, 0.88),
        spec: 0.82,
      });
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        calls.push({
          primitive: 'cone',
          pos: [Math.sin(ang) * 0.72, cy + 0.32, Math.cos(ang) * 0.72],
          scale: [0.36, 0.62, 0.36],
          color: gold,
          spec: 0.85,
          shininess: 90,
        });
        calls.push({
          primitive: 'sphere',
          pos: [Math.sin(ang) * 0.88, cy - 0.1, Math.cos(ang) * 0.88],
          scale: [0.22, 0.22, 0.14],
          color: i % 2 === 0 ? c : a,
          spec: 0.92,
          shininess: 96,
        });
      }
      break;
    }

    case 'valkyrie': {
      const wingCol = mixRgb(c, [0.97, 0.92, 0.76], 0.52);
      calls.push({
        primitive: 'sphere',
        pos: [0, cy, 0],
        scale: [1.55, 1.22, 1.55],
        color: c,
        spec: 0.72,
        shininess: 72,
      });
      calls.push({
        primitive: 'torus',
        pos: [0, cy - 0.28, 0],
        scale: [1.56, 0.52, 1.56],
        color: gold,
        spec: 0.8,
      });
      for (const side of [-1, 1]) {
        calls.push({
          primitive: 'bevelBox',
          pos: [side * 1.05, cy + 0.34, -0.08],
          rot: [0.22, side * -0.24, side * -0.52],
          scale: [1.18, 0.24, 0.52],
          color: wingCol,
          spec: 0.78,
        });
        calls.push({
          primitive: 'bevelBox',
          pos: [side * 1.25, cy + 0.66, -0.18],
          rot: [0.28, side * -0.32, side * -0.74],
          scale: [1.05, 0.2, 0.42],
          color: wingCol,
          spec: 0.78,
        });
      }
      break;
    }

    case 'dominus': {
      calls.push({
        primitive: 'bevelBox',
        pos: [0, cy + 0.05, -0.06],
        scale: [1.65, 1.58, 1.58],
        color: c,
        spec: 0.55,
      });
      // Deep shadowed face cavity
      calls.push({
        primitive: 'box',
        pos: [0, cy + 0.02, 0.52],
        scale: [1.04, 1.12, 0.62],
        color: [0.05, 0.05, 0.07],
        mode: 2,
      });
      calls.push({
        primitive: 'cone',
        pos: [0, cy + 1.04, -0.14],
        rot: [-0.26, 0, 0],
        scale: [1.58, 0.72, 1.58],
        color: shadeRgb(c, 0.86),
      });
      // Twin gold collar clasps + subtle side wings
      for (const side of [-1, 1]) {
        calls.push({
          primitive: 'sphere',
          pos: [side * 0.66, cy - 0.66, 0.54],
          scale: [0.28, 0.28, 0.28],
          color: gold,
          spec: 0.85,
        });
        calls.push({
          primitive: 'bevelBox',
          pos: [side * 1.08, cy + 0.2, -0.16],
          rot: [0.1, side * -0.2, side * -0.35],
          scale: [0.72, 0.22, 0.46],
          color: a,
          spec: 0.65,
        });
      }
      break;
    }

    case 'wizard': {
      calls.push({
        primitive: 'cylinder',
        pos: [0, cy - 0.36, 0],
        scale: [2.4, 0.14, 2.4],
        color: c,
      });
      calls.push({
        primitive: 'cone',
        pos: [0, cy + 0.46, -0.06],
        rot: [-0.14, 0, 0.08],
        scale: [1.42, 1.65, 1.42],
        color: c,
      });
      calls.push({
        primitive: 'cylinder',
        pos: [0, cy - 0.2, 0],
        scale: [1.46, 0.2, 1.46],
        color: gold,
        spec: 0.8,
      });
      break;
    }

    case 'fedora': {
      calls.push({
        primitive: 'cylinder',
        pos: [0, cy - 0.28, 0],
        scale: [2.25, 0.15, 2.25],
        color: c,
      });
      calls.push({
        primitive: 'cylinder',
        pos: [0, cy + 0.18, 0],
        scale: [1.45, 0.84, 1.45],
        color: c,
      });
      calls.push({
        primitive: 'cylinder',
        pos: [0, cy - 0.08, 0],
        scale: [1.5, 0.2, 1.5],
        color: shadeRgb(a, 0.6),
        spec: 0.55,
      });
      break;
    }

    case 'helmet': {
      calls.push({
        primitive: 'sphere',
        pos: [0, cy + 0.08, 0],
        scale: [1.62, 1.48, 1.62],
        color: c,
        spec: 0.72,
        shininess: 76,
      });
      calls.push({
        primitive: 'bevelBox',
        pos: [0, cy - 0.02, 0.62],
        scale: [1.14, 0.44, 0.48],
        color: dark,
        spec: 0.9,
        shininess: 96,
      });
      calls.push({
        primitive: 'bevelBox',
        pos: [0, cy + 0.82, -0.04],
        scale: [0.22, 0.34, 1.38],
        color: a,
        spec: 0.75,
      });
      break;
    }

    case 'wings': {
      for (const side of [-1, 1]) {
        calls.push({
          primitive: 'bevelBox',
          pos: [side * 0.92, cy + 0.26, 0],
          rot: [0.12, side * 0.32, side * 0.26],
          scale: [1.55, 0.62, 0.14],
          color: c,
          spec: 0.6,
        });
        calls.push({
          primitive: 'bevelBox',
          pos: [side * 0.76, cy - 0.22, 0.04],
          rot: [0.14, side * 0.26, side * -0.18],
          scale: [1.22, 0.46, 0.12],
          color: mixRgb(c, a, 0.45),
        });
      }
      calls.push({
        primitive: 'sphere',
        pos: [0, cy + 0.06, 0.08],
        scale: [0.42, 0.42, 0.28],
        color: gold,
        spec: 0.8,
      });
      break;
    }

    case 'cape': {
      calls.push({
        primitive: 'bevelBox',
        pos: [0, cy - 0.06, 0],
        rot: [0.16, 0, 0],
        scale: [1.58, 1.95, 0.14],
        color: c,
        spec: 0.25,
      });
      calls.push({
        primitive: 'bevelBox',
        pos: [0, cy + 0.88, 0.12],
        scale: [1.66, 0.24, 0.34],
        color: shadeRgb(c, 0.72),
      });
      calls.push({
        primitive: 'sphere',
        pos: [0, cy + 0.86, 0.3],
        scale: [0.26, 0.26, 0.18],
        color: gold,
        spec: 0.85,
      });
      break;
    }

    case 'glasses': {
      for (const side of [-1, 1]) {
        calls.push({
          primitive: 'bevelBox',
          pos: [side * 0.56, cy, 0.45],
          scale: [0.84, 0.48, 0.12],
          color: dark,
          spec: 0.92,
          shininess: 96,
        });
        calls.push({
          primitive: 'bevelBox',
          pos: [side * 0.98, cy + 0.06, -0.15],
          scale: [0.1, 0.12, 1.25],
          color: c,
        });
      }
      calls.push({
        primitive: 'bevelBox',
        pos: [0, cy + 0.14, 0.46],
        scale: [1.96, 0.12, 0.14],
        color: c,
        spec: 0.7,
      });
      break;
    }

    case 'headphones': {
      calls.push({
        primitive: 'torus',
        pos: [0, cy + 0.22, 0],
        rot: [Math.PI * 0.5, 0, 0],
        scale: [1.55, 0.5, 1.55],
        color: c,
        spec: 0.6,
      });
      for (const side of [-1, 1]) {
        calls.push({
          primitive: 'cylinder',
          pos: [side * 0.84, cy - 0.12, 0],
          rot: [0, 0, Math.PI * 0.5],
          scale: [0.78, 0.34, 0.78],
          color: dark,
          spec: 0.5,
        });
        calls.push({
          primitive: 'cylinder',
          pos: [side * 0.96, cy - 0.12, 0],
          rot: [0, 0, Math.PI * 0.5],
          scale: [0.56, 0.18, 0.56],
          color: a,
          spec: 0.8,
        });
      }
      break;
    }

    case 'halo': {
      calls.push({
        primitive: 'torus',
        pos: [0, cy + 0.1, 0],
        rot: [0.22, 0, 0],
        scale: [1.85, 0.9, 1.85],
        color: mixRgb(c, [1.0, 0.94, 0.6], 0.5),
        mode: 2,
      });
      break;
    }

    case 'sword': {
      const tilt = 0.45;
      // Pommel + grip
      calls.push({
        primitive: 'sphere',
        pos: [-0.52, cy - 0.78, 0],
        scale: [0.28, 0.28, 0.28],
        color: gold,
        spec: 0.85,
      });
      calls.push({
        primitive: 'cylinder',
        pos: [-0.36, cy - 0.54, 0],
        rot: [0, 0, -tilt],
        scale: [0.16, 0.58, 0.16],
        color: dark,
      });
      // Crossguard
      calls.push({
        primitive: 'bevelBox',
        pos: [-0.18, cy - 0.26, 0],
        rot: [0, 0, -tilt],
        scale: [0.92, 0.16, 0.26],
        color: c,
        spec: 0.78,
      });
      // Blade
      calls.push({
        primitive: 'bevelBox',
        pos: [0.34, cy + 0.52, 0],
        rot: [0, 0, -tilt],
        scale: [0.24, 1.86, 0.08],
        color: silver,
        spec: 0.95,
        shininess: 100,
      });
      break;
    }

    case 'staff': {
      calls.push({
        primitive: 'cylinder',
        pos: [0, cy - 0.05, 0],
        rot: [0, 0, -0.18],
        scale: [0.16, 2.35, 0.16],
        color: [0.42, 0.28, 0.18],
      });
      calls.push({
        primitive: 'torus',
        pos: [0.2, cy + 0.95, 0],
        rot: [Math.PI * 0.5, 0, -0.18],
        scale: [0.58, 0.45, 0.58],
        color: gold,
        spec: 0.85,
      });
      calls.push({
        primitive: 'sphere',
        pos: [0.2, cy + 0.95, 0],
        scale: [0.48, 0.48, 0.48],
        color: c,
        mode: 2,
      });
      break;
    }

    case 'blaster': {
      calls.push({
        primitive: 'bevelBox',
        pos: [0, cy + 0.1, 0],
        scale: [0.44, 0.52, 1.56],
        color: c,
        spec: 0.72,
      });
      calls.push({
        primitive: 'cylinder',
        pos: [0, cy + 0.18, 0.96],
        rot: [Math.PI * 0.5, 0, 0],
        scale: [0.26, 0.65, 0.26],
        color: dark,
        spec: 0.85,
      });
      calls.push({
        primitive: 'bevelBox',
        pos: [0, cy - 0.36, -0.34],
        rot: [0.28, 0, 0],
        scale: [0.3, 0.66, 0.36],
        color: dark,
      });
      calls.push({
        primitive: 'sphere',
        pos: [0, cy + 0.18, 1.3],
        scale: [0.2, 0.2, 0.2],
        color: a,
        mode: 2,
      });
      break;
    }

    case 'shield': {
      calls.push({
        primitive: 'bevelBox',
        pos: [0, cy, 0],
        scale: [1.56, 1.82, 0.18],
        color: c,
        spec: 0.65,
      });
      calls.push({
        primitive: 'bevelBox',
        pos: [0, cy, 0.08],
        scale: [1.18, 1.44, 0.1],
        color: shadeRgb(c, 0.75),
      });
      calls.push({
        primitive: 'sphere',
        pos: [0, cy + 0.06, 0.16],
        scale: [0.46, 0.46, 0.24],
        color: gold,
        spec: 0.9,
      });
      break;
    }

    case 'head': {
      const hy = cy - 0.05;
      calls.push({
        primitive: 'head',
        pos: [0, hy, 0],
        scale: [1.45, 1.38, 1.45],
        color: c,
        spec: 0.48,
        shininess: 56,
      });
      // Classic eyes + smile
      calls.push({
        primitive: 'sphere',
        pos: [-0.25, hy + 0.12, 0.73],
        scale: [0.16, 0.2, 0.06],
        color: [0.09, 0.1, 0.12],
        mode: 2,
      });
      calls.push({
        primitive: 'sphere',
        pos: [0.25, hy + 0.12, 0.73],
        scale: [0.16, 0.2, 0.06],
        color: [0.09, 0.1, 0.12],
        mode: 2,
      });
      calls.push({
        primitive: 'box',
        pos: [0, hy - 0.22, 0.73],
        scale: [0.34, 0.08, 0.06],
        color: [0.09, 0.1, 0.12],
        mode: 2,
      });
      break;
    }

    case 'bundle': {
      // Stylized miniature R15 figure on plinth
      const base = 0.16;
      const skin: RgbColor = [0.88, 0.9, 0.94];
      calls.push({ primitive: 'bevelBox', pos: [-0.24, base + 0.42, 0], scale: [0.38, 0.82, 0.38], color: shadeRgb(c, 0.76) });
      calls.push({ primitive: 'bevelBox', pos: [0.24, base + 0.42, 0], scale: [0.38, 0.82, 0.38], color: shadeRgb(c, 0.76) });
      calls.push({ primitive: 'bevelBox', pos: [0, base + 1.24, 0], scale: [0.88, 0.82, 0.46], color: c });
      calls.push({ primitive: 'bevelBox', pos: [-0.66, base + 1.22, 0], scale: [0.36, 0.8, 0.36], color: a });
      calls.push({ primitive: 'bevelBox', pos: [0.66, base + 1.22, 0], scale: [0.36, 0.8, 0.36], color: a });
      calls.push({ primitive: 'head', pos: [0, base + 1.94, 0], scale: [0.54, 0.52, 0.54], color: skin });
      break;
    }

    case 'shirt': {
      calls.push({
        primitive: 'bevelBox',
        pos: [0, cy, 0],
        scale: [1.34, 1.38, 0.66],
        color: c,
      });
      calls.push({
        primitive: 'bevelBox',
        pos: [-0.94, cy + 0.16, 0],
        rot: [0, 0, 0.18],
        scale: [0.54, 0.96, 0.54],
        color: shadeRgb(c, 0.94),
      });
      calls.push({
        primitive: 'bevelBox',
        pos: [0.94, cy + 0.16, 0],
        rot: [0, 0, -0.18],
        scale: [0.54, 0.96, 0.54],
        color: shadeRgb(c, 0.94),
      });
      calls.push({
        primitive: 'bevelBox',
        pos: [0, cy + 0.68, 0],
        scale: [0.58, 0.18, 0.46],
        color: a,
      });
      break;
    }

    case 'pants': {
      calls.push({
        primitive: 'bevelBox',
        pos: [0, cy + 0.48, 0],
        scale: [1.28, 0.42, 0.64],
        color: c,
      });
      calls.push({
        primitive: 'bevelBox',
        pos: [-0.34, cy - 0.28, 0],
        scale: [0.56, 1.24, 0.58],
        color: c,
      });
      calls.push({
        primitive: 'bevelBox',
        pos: [0.34, cy - 0.28, 0],
        scale: [0.56, 1.24, 0.58],
        color: c,
      });
      calls.push({
        primitive: 'box',
        pos: [0, cy + 0.62, 0],
        scale: [1.32, 0.14, 0.68],
        color: dark,
        spec: 0.65,
      });
      break;
    }

    default: {
      // Stylized geometric emblem / crate accessory
      calls.push({
        primitive: 'bevelBox',
        pos: [0, cy, 0],
        rot: [0.25, 0.4, 0.15],
        scale: [1.26, 1.26, 1.26],
        color: c,
        spec: 0.62,
      });
      calls.push({
        primitive: 'torus',
        pos: [0, cy, 0],
        rot: [0.65, 0.2, 0.3],
        scale: [1.75, 0.45, 1.75],
        color: a,
        spec: 0.8,
      });
      break;
    }
  }

  return calls;
}

/* ============================================================================
 * 2D <canvas> Fallback Renderer for Catalog Items
 * ========================================================================== */

function renderItem2DFallback(canvas: HTMLCanvasElement, item: ResolvedItem): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#f2f4f8');
  bg.addColorStop(1, '#d8dfe9');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const cx = W * 0.5;
  const cy = H * 0.5;
  const u = Math.min(W, H) / 240;

  // Soft floor shadow
  ctx.fillStyle = 'rgba(25, 27, 29, 0.14)';
  ctx.beginPath();
  ctx.ellipse(cx, cy + 68 * u, 54 * u, 11 * u, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.translate(cx, cy - 4 * u);
  ctx.strokeStyle = 'rgba(25, 27, 29, 0.28)';
  ctx.lineWidth = Math.max(1.5, 2 * u);

  if (item.archetype === 'crown') {
    ctx.fillStyle = '#f5c738';
    ctx.beginPath();
    ctx.moveTo(-48 * u, 28 * u);
    ctx.lineTo(-56 * u, -24 * u);
    ctx.lineTo(-20 * u, 2 * u);
    ctx.lineTo(0, -38 * u);
    ctx.lineTo(20 * u, 2 * u);
    ctx.lineTo(56 * u, -24 * u);
    ctx.lineTo(48 * u, 28 * u);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (item.archetype === 'sword' || item.archetype === 'staff') {
    ctx.rotate(-0.45);
    ctx.fillStyle = '#3c4049';
    ctx.fillRect(-7 * u, 16 * u, 14 * u, 30 * u);
    ctx.fillStyle = item.primaryCss;
    ctx.fillRect(-26 * u, 8 * u, 52 * u, 11 * u);
    ctx.fillStyle = item.archetype === 'sword' ? '#d4dbe6' : item.accentCss;
    ctx.fillRect(-8 * u, -66 * u, 16 * u, 74 * u);
    ctx.strokeRect(-8 * u, -66 * u, 16 * u, 74 * u);
  } else if (item.archetype === 'head') {
    ctx.fillStyle = item.primaryCss;
    ctx.beginPath();
    ctx.roundRect(-42 * u, -42 * u, 84 * u, 84 * u, 24 * u);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#191b1d';
    ctx.beginPath();
    ctx.arc(-15 * u, -8 * u, 5 * u, 0, Math.PI * 2);
    ctx.arc(15 * u, -8 * u, 5 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.lineWidth = 3 * u;
    ctx.arc(0, 8 * u, 15 * u, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  } else {
    // Stylized rounded silhouette for hats, accessories, clothing, bundles
    ctx.fillStyle = item.primaryCss;
    ctx.beginPath();
    ctx.roundRect(-48 * u, -34 * u, 96 * u, 68 * u, 16 * u);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = item.accentCss;
    ctx.beginPath();
    ctx.roundRect(-34 * u, -10 * u, 68 * u, 16 * u, 8 * u);
    ctx.fill();
  }

  ctx.restore();

  // Subtle title caption at bottom
  ctx.fillStyle = '#191b1d';
  ctx.font = `700 ${Math.max(10, Math.round(12 * u))}px "Builder Sans", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  const label = item.title.length > 26 ? `${item.title.slice(0, 25)}…` : item.title;
  ctx.fillText(label, cx, H - 12 * u);
}

/* ============================================================================
 * Modern Roblox 3D Thumbnail Fetching (Wisp) + OBJ/MTL WebGL1 Turntable
 * ========================================================================== */

const THUMB3D_API_ASSET = 'https://thumbnails.roblox.com/v1/assets-thumbnail-3d';
const THUMB3D_API_AVATAR = 'https://thumbnails.roblox.com/v1/users/avatar-3d';
const THUMB2D_API_ASSET = 'https://thumbnails.roblox.com/v1/assets';
const THUMB2D_API_AVATAR = 'https://thumbnails.roblox.com/v1/users/avatar';

function extractNumericId(spec: ItemPreviewSpec): { assetId?: number; userId?: number } {
  if (typeof spec.userId === 'number' && Number.isFinite(spec.userId) && spec.userId > 0) {
    return { userId: Math.floor(spec.userId) };
  }
  if (typeof spec.assetId === 'number' && Number.isFinite(spec.assetId) && spec.assetId > 0) {
    return { assetId: Math.floor(spec.assetId) };
  }
  const key = String(spec.itemKey || '').trim();
  if (/^\d+$/.test(key)) {
    const id = Number(key);
    if (Number.isFinite(id) && id > 0) return { assetId: id };
  }
  const m = /^(?:Asset|Hat|Accessory|Gear|Head|Shirt|Pants)_(\d+)$/i.exec(key);
  if (m) {
    const id = Number(m[1]);
    if (Number.isFinite(id) && id > 0) return { assetId: id };
  }
  return {};
}

function resolveRbxCdnHashUrl(hashOrUrl: string): string {
  const trimmed = hashOrUrl.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://tr.rbxcdn.com/${encodeURIComponent(trimmed)}`;
}

function resolveRbxCdnBucketUrl(hashOrUrl: string): string {
  const trimmed = hashOrUrl.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  let i = 31;
  for (let idx = 0; idx < trimmed.length; idx++) {
    i ^= trimmed.charCodeAt(idx);
  }
  return `https://t${Math.abs(i) % 8}.rbxcdn.com/${encodeURIComponent(trimmed)}`;
}

async function fetchRbxCdnResource(hashOrUrl: string, signal?: AbortSignal): Promise<Response | null> {
  const primary = resolveRbxCdnHashUrl(hashOrUrl);
  if (!primary) return null;
  try {
    const res = await wispFetch(primary, { signal, includeAuth: false });
    if (res.ok) return res;
  } catch {
    if (signal?.aborted) return null;
  }
  const secondary = resolveRbxCdnBucketUrl(hashOrUrl);
  if (secondary && secondary !== primary) {
    try {
      const res = await wispFetch(secondary, { signal, includeAuth: false });
      if (res.ok) return res;
    } catch {
      return null;
    }
  }
  return null;
}

function parseMtlText(text: string): Map<string, ParsedObjMaterial> {
  const out = new Map<string, ParsedObjMaterial>();
  let cur: ParsedObjMaterial | null = null;
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const cmd = parts[0];
    if (cmd === 'newmtl' && parts.length >= 2) {
      const name = parts.slice(1).join(' ');
      cur = { name, kd: [0.85, 0.85, 0.85], mapKd: '' };
      out.set(name, cur);
    } else if (cur && cmd === 'Kd' && parts.length >= 4) {
      const r = Number(parts[1]);
      const g = Number(parts[2]);
      const b = Number(parts[3]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        cur.kd = [Math.min(1, Math.max(0, r)), Math.min(1, Math.max(0, g)), Math.min(1, Math.max(0, b))];
      }
    } else if (cur && cmd === 'map_Kd' && parts.length >= 2) {
      cur.mapKd = parts[parts.length - 1];
    }
  }
  return out;
}

function parseObjText(text: string, manifest: RobloxThumb3DManifest): {
  groups: ParsedObjGroup[];
  center: [number, number, number];
  radius: number;
} {
  const positions: Array<[number, number, number]> = [];
  const uvs: Array<[number, number]> = [];
  const normals: Array<[number, number, number]> = [];
  const buckets = new Map<string, number[]>();
  let currentMat = '';
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const getBucket = (mat: string): number[] => {
    let arr = buckets.get(mat);
    if (!arr) {
      arr = [];
      buckets.set(mat, arr);
    }
    return arr;
  };

  const resolveIdx = (raw: number, len: number): number => {
    if (!raw || !Number.isFinite(raw)) return -1;
    const idx = raw > 0 ? raw - 1 : len + raw;
    return idx >= 0 && idx < len ? idx : -1;
  };

  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const cmd = parts[0];
    if (cmd === 'v' && parts.length >= 4) {
      const x = Number(parts[1]);
      const y = Number(parts[2]);
      const z = Number(parts[3]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        positions.push([x, y, z]);
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (z > maxZ) maxZ = z;
      }
    } else if (cmd === 'vt' && parts.length >= 3) {
      const u = Number(parts[1]);
      const v = Number(parts[2]);
      if (Number.isFinite(u) && Number.isFinite(v)) {
        uvs.push([u, 1 - v]);
      }
    } else if (cmd === 'vn' && parts.length >= 4) {
      const nx = Number(parts[1]);
      const ny = Number(parts[2]);
      const nz = Number(parts[3]);
      if (Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz)) {
        normals.push([nx, ny, nz]);
      }
    } else if (cmd === 'usemtl' && parts.length >= 2) {
      currentMat = parts.slice(1).join(' ');
    } else if (cmd === 'f' && parts.length >= 4) {
      const corners: Array<{ v: number; vt: number; vn: number }> = [];
      for (let i = 1; i < parts.length; i++) {
        const seg = parts[i].split('/');
        const vi = resolveIdx(Number(seg[0]), positions.length);
        if (vi < 0) continue;
        const vti = seg.length > 1 && seg[1] ? resolveIdx(Number(seg[1]), uvs.length) : -1;
        const vni = seg.length > 2 && seg[2] ? resolveIdx(Number(seg[2]), normals.length) : -1;
        corners.push({ v: vi, vt: vti, vn: vni });
      }
      const bucket = getBucket(currentMat);
      for (let i = 1; i + 1 < corners.length; i++) {
        const c0 = corners[0];
        const c1 = corners[i];
        const c2 = corners[i + 1];
        const p0 = positions[c0.v];
        const p1 = positions[c1.v];
        const p2 = positions[c2.v];
        const e1x = p1[0] - p0[0];
        const e1y = p1[1] - p0[1];
        const e1z = p1[2] - p0[2];
        const e2x = p2[0] - p0[0];
        const e2y = p2[1] - p0[1];
        const e2z = p2[2] - p0[2];
        let fnx = e1y * e2z - e1z * e2y;
        let fny = e1z * e2x - e1x * e2z;
        let fnz = e1x * e2y - e1y * e2x;
        const flen = Math.hypot(fnx, fny, fnz) || 1;
        fnx /= flen;
        fny /= flen;
        fnz /= flen;

        for (const c of [c0, c1, c2]) {
          const pos = positions[c.v];
          const n = c.vn >= 0 ? normals[c.vn] : [fnx, fny, fnz];
          const uv = c.vt >= 0 ? uvs[c.vt] : [0, 0];
          bucket.push(pos[0], pos[1], pos[2], n[0], n[1], n[2], uv[0], uv[1]);
        }
      }
    }
  }

  const groups: ParsedObjGroup[] = [];
  for (const [materialName, arr] of buckets.entries()) {
    if (arr.length === 0) continue;
    groups.push({
      materialName,
      vertices: new Float32Array(arr),
      vertexCount: arr.length / 8,
    });
  }

  let center: [number, number, number] = [0, 0, 0];
  let radius = 1;
  if (manifest.aabb?.min && manifest.aabb?.max) {
    const mn = manifest.aabb.min;
    const mx = manifest.aabb.max;
    center = [(mn.x + mx.x) * 0.5, (mn.y + mx.y) * 0.5, (mn.z + mx.z) * 0.5];
    radius = Math.max(0.25, Math.hypot(mx.x - mn.x, mx.y - mn.y, mx.z - mn.z) * 0.5);
  } else if (Number.isFinite(minX) && Number.isFinite(maxX)) {
    center = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5];
    radius = Math.max(0.25, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5);
  }

  return { groups, center, radius };
}

export async function fetchModernThumb2DUrl(
  target: { assetId?: number; userId?: number },
  signal?: AbortSignal,
): Promise<string | null> {
  try {
    const url = target.userId
      ? `${THUMB2D_API_AVATAR}?userIds=${encodeURIComponent(String(target.userId))}&size=420x420&format=Png&isCircular=false`
      : target.assetId
        ? `${THUMB2D_API_ASSET}?assetIds=${encodeURIComponent(String(target.assetId))}&returnPolicy=PlaceHolder&size=420x420&format=Png&isCircular=false`
        : '';
    if (!url) return null;
    const res = await wispFetch(url, { signal, includeAuth: false });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: Array<{ state?: string; imageUrl?: string }> };
    const entry = json?.data?.[0];
    if (entry && entry.imageUrl && (!entry.state || entry.state === 'Completed')) {
      return entry.imageUrl;
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchModernThumb3D(
  target: { assetId?: number; userId?: number },
  signal?: AbortSignal,
): Promise<ParsedThumb3DAsset | null> {
  const endpoint = target.userId
    ? `${THUMB3D_API_AVATAR}?userId=${encodeURIComponent(String(target.userId))}`
    : target.assetId
      ? `${THUMB3D_API_ASSET}?assetId=${encodeURIComponent(String(target.assetId))}`
      : '';
  if (!endpoint) return null;

  try {
    const metaRes = await wispFetch(endpoint, { signal, includeAuth: false });
    if (!metaRes.ok) return null;
    const metaJson = (await metaRes.json()) as { state?: string; imageUrl?: string };
    if (!metaJson || !metaJson.imageUrl || (metaJson.state && metaJson.state !== 'Completed')) {
      return null;
    }

    const manifestRes = await wispFetch(metaJson.imageUrl, { signal, includeAuth: false });
    if (!manifestRes.ok) return null;
    const manifest = (await manifestRes.json()) as RobloxThumb3DManifest;
    if (!manifest || !manifest.obj) return null;

    const objRes = await fetchRbxCdnResource(manifest.obj, signal);
    if (!objRes) return null;
    const objText = await objRes.text();

    let materials = new Map<string, ParsedObjMaterial>();
    if (manifest.mtl) {
      const mtlRes = await fetchRbxCdnResource(manifest.mtl, signal);
      if (mtlRes) {
        materials = parseMtlText(await mtlRes.text());
      }
    }

    const textures = new Map<string, string>();
    const objectUrls: string[] = [];
    const texKeys = new Set<string>(manifest.textures || []);
    for (const mat of materials.values()) {
      if (mat.mapKd) texKeys.add(mat.mapKd);
    }

    await Promise.all(
      Array.from(texKeys).map(async (texKey) => {
        const texRes = await fetchRbxCdnResource(texKey, signal);
        if (!texRes) return;
        try {
          const blob = await texRes.blob();
          const objUrl = URL.createObjectURL(blob);
          objectUrls.push(objUrl);
          textures.set(texKey, objUrl);
        } catch {
          // skip unreadable texture
        }
      }),
    );

    const parsed = parseObjText(objText, manifest);
    if (parsed.groups.length === 0) {
      for (const u of objectUrls) URL.revokeObjectURL(u);
      return null;
    }

    return {
      manifest,
      groups: parsed.groups,
      materials,
      textures,
      objectUrls,
      center: parsed.center,
      radius: parsed.radius,
    };
  } catch {
    return null;
  }
}

interface ObjViewerHandle {
  setAutoRotate(enabled: boolean): void;
  resetCamera(): void;
  dispose(): void;
}

function mountObjTurntableViewer(
  container: HTMLElement,
  asset: ParsedThumb3DAsset,
  initialAutoRotate: boolean,
  background?: string,
): ObjViewerHandle | null {
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  canvas.style.cursor = 'grab';
  if (background) canvas.style.background = background;

  const gl = canvas.getContext('webgl', { alpha: true, antialias: true });
  if (!gl) return null;

  const vsSrc = `
    attribute vec3 aPos;
    attribute vec3 aNorm;
    attribute vec2 aUv;
    uniform mat4 uMvp;
    varying vec3 vNorm;
    varying vec2 vUv;
    void main() {
      vNorm = aNorm;
      vUv = aUv;
      gl_Position = uMvp * vec4(aPos, 1.0);
    }
  `;
  const fsSrc = `
    precision mediump float;
    uniform vec3 uColor;
    uniform sampler2D uTex;
    uniform float uHasTex;
    varying vec3 vNorm;
    varying vec2 vUv;
    void main() {
      vec3 n = normalize(vNorm);
      vec3 keyDir = normalize(vec3(0.45, 0.72, 0.55));
      vec3 fillDir = normalize(vec3(-0.5, 0.25, -0.45));
      float diff = max(dot(n, keyDir), 0.0) * 0.75 + max(dot(n, fillDir), 0.0) * 0.28 + 0.32;
      vec4 base = uHasTex > 0.5 ? texture2D(uTex, vUv) : vec4(uColor, 1.0);
      if (base.a < 0.08) discard;
      gl_FragColor = vec4(base.rgb * diff, base.a);
    }
  `;

  const compile = (type: number, src: string): WebGLShader | null => {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  };

  const vs = compile(gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }

  const aPos = gl.getAttribLocation(prog, 'aPos');
  const aNorm = gl.getAttribLocation(prog, 'aNorm');
  const aUv = gl.getAttribLocation(prog, 'aUv');
  const uMvp = gl.getUniformLocation(prog, 'uMvp');
  const uColor = gl.getUniformLocation(prog, 'uColor');
  const uTex = gl.getUniformLocation(prog, 'uTex');
  const uHasTex = gl.getUniformLocation(prog, 'uHasTex');

  const glTextures = new Map<string, WebGLTexture>();
  const images: HTMLImageElement[] = [];
  for (const [key, url] of asset.textures.entries()) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (disposed) return;
      const tex = gl.createTexture();
      if (!tex) return;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      glTextures.set(key, tex);
    };
    img.src = url;
    images.push(img);
  }

  const drawItems = asset.groups.map((g) => {
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, g.vertices, gl.STATIC_DRAW);
    const mat = asset.materials.get(g.materialName);
    return {
      vbo,
      vertexCount: g.vertexCount,
      kd: mat ? mat.kd : ([0.85, 0.85, 0.85] as RgbColor),
      mapKd: mat ? mat.mapKd : '',
    };
  });

  container.innerHTML = '';
  container.appendChild(canvas);

  const badge = document.createElement('span');
  badge.textContent = '3D';
  badge.style.cssText =
    'position:absolute;top:8px;left:8px;padding:2px 7px;border-radius:999px;background:rgba(15,23,42,0.72);color:#fff;font-size:11px;font-weight:700;pointer-events:none';
  container.appendChild(badge);

  let disposed = false;
  let rafId = 0;
  let autoRotate = initialAutoRotate;
  let yaw = 0.45;
  let pitch = 0.2;
  const defaultDist = Math.max(1.5, asset.radius * 3.1);
  let dist = defaultDist;
  const fovDeg = asset.manifest.camera?.fov && asset.manifest.camera.fov > 10 && asset.manifest.camera.fov < 120
    ? asset.manifest.camera.fov
    : 45;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let lastTime = performance.now();

  const multiply4 = (a: Float32Array, b: Float32Array): Float32Array => {
    const out = new Float32Array(16);
    for (let col = 0; col < 4; col++) {
      for (let row = 0; row < 4; row++) {
        out[col * 4 + row] =
          a[row] * b[col * 4] +
          a[4 + row] * b[col * 4 + 1] +
          a[8 + row] * b[col * 4 + 2] +
          a[12 + row] * b[col * 4 + 3];
      }
    }
    return out;
  };

  const render = (now: number) => {
    if (disposed) return;
    const dt = Math.min(0.1, (now - lastTime) * 0.001);
    lastTime = now;
    if (autoRotate && !dragging) yaw += dt * 0.65;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);

    const aspect = w / h;
    const f = 1 / Math.tan((fovDeg * Math.PI) / 360);
    const near = 0.05;
    const far = Math.max(50, dist * 10);
    const proj = new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) / (near - far), -1,
      0, 0, (2 * far * near) / (near - far), 0,
    ]);

    const cx = asset.center[0];
    const cy = asset.center[1];
    const cz = asset.center[2];
    const ex = cx + Math.sin(yaw) * Math.cos(pitch) * dist;
    const ey = cy + Math.sin(pitch) * dist;
    const ez = cz + Math.cos(yaw) * Math.cos(pitch) * dist;

    let zx = ex - cx;
    let zy = ey - cy;
    let zz = ez - cz;
    const zlen = Math.hypot(zx, zy, zz) || 1;
    zx /= zlen; zy /= zlen; zz /= zlen;
    let xx = zz;
    let xy = 0;
    let xz = -zx;
    const xlen = Math.hypot(xx, xy, xz) || 1;
    xx /= xlen; xy /= xlen; xz /= xlen;
    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;
    const view = new Float32Array([
      xx, yx, zx, 0,
      xy, yy, zy, 0,
      xz, yz, zz, 0,
      -(xx * ex + xy * ey + xz * ez),
      -(yx * ex + yy * ey + yz * ez),
      -(zx * ex + zy * ey + zz * ez),
      1,
    ]);

    const mvp = multiply4(proj, view);
    gl.useProgram(prog);
    gl.uniformMatrix4fv(uMvp, false, mvp);
    gl.uniform1i(uTex, 0);

    for (const item of drawItems) {
      gl.bindBuffer(gl.ARRAY_BUFFER, item.vbo);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(aNorm);
      gl.vertexAttribPointer(aNorm, 3, gl.FLOAT, false, 32, 12);
      gl.enableVertexAttribArray(aUv);
      gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 32, 24);
      gl.uniform3f(uColor, item.kd[0], item.kd[1], item.kd[2]);
      const tex = item.mapKd ? glTextures.get(item.mapKd) : undefined;
      if (tex) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform1f(uHasTex, 1);
      } else {
        gl.uniform1f(uHasTex, 0);
      }
      gl.drawArrays(gl.TRIANGLES, 0, item.vertexCount);
    }

    rafId = requestAnimationFrame(render);
  };

  const onDown = (e: PointerEvent) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.style.cursor = 'grabbing';
    canvas.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    yaw -= dx * 0.01;
    pitch = Math.max(-1.2, Math.min(1.2, pitch + dy * 0.01));
  };
  const onUp = () => {
    dragging = false;
    canvas.style.cursor = 'grab';
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    dist = Math.max(asset.radius * 1.4, Math.min(asset.radius * 8, dist * (e.deltaY > 0 ? 1.08 : 0.92)));
  };

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  rafId = requestAnimationFrame(render);

  return {
    setAutoRotate(enabled: boolean): void {
      autoRotate = enabled;
    },
    resetCamera(): void {
      yaw = 0.45;
      pitch = 0.2;
      dist = defaultDist;
    },
    dispose(): void {
      disposed = true;
      cancelAnimationFrame(rafId);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
      for (const item of drawItems) {
        if (item.vbo) gl.deleteBuffer(item.vbo);
      }
      for (const tex of glTextures.values()) gl.deleteTexture(tex);
      for (const url of asset.objectUrls) URL.revokeObjectURL(url);
      for (const img of images) img.src = '';
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    },
  };
}

function renderReal2DThumbnail(container: HTMLElement, src: string, title: string): void {
  container.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.style.cssText =
    'position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center;padding:8px;background:var(--rbx-surface)';
  const img = document.createElement('img');
  img.src = src;
  img.alt = title;
  img.style.cssText = 'max-width:94%;max-height:94%;object-fit:contain;border-radius:6px';
  if (/^https?:\/\//i.test(src)) img.crossOrigin = 'anonymous';
  wrap.appendChild(img);

  const badge = document.createElement('span');
  badge.textContent = '2D';
  badge.style.cssText =
    'position:absolute;top:8px;left:8px;padding:2px 7px;border-radius:999px;background:rgba(15,23,42,0.72);color:#fff;font-size:11px;font-weight:700;pointer-events:none';
  wrap.appendChild(badge);
  container.appendChild(wrap);
}

/* ============================================================================
 * Public Entrypoint: mountItemPreview3D
 * ========================================================================== */

export function mountItemPreview3D(
  container: HTMLElement,
  item: ItemPreviewSpec,
  opts: ItemPreview3DOptions = {},
): ItemPreview3DHandle {
  let resolved = resolveItem(item);
  let mode: RenderMode = opts.initialMode || '3d';
  let autoRotate = opts.autoRotate !== false;
  let disposed = false;
  let activeAbort: AbortController | null = null;
  let objViewer: ObjViewerHandle | null = null;
  let stage: ReturnType<typeof createInteractiveStage> | null = null;

  const stopActive = (): void => {
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
    if (objViewer) {
      objViewer.dispose();
      objViewer = null;
    }
    if (stage) {
      stage.dispose();
      stage = null;
    }
  };

  const mountFallbackStage = (): void => {
    if (stage) return;
    container.innerHTML = '';
    stage = createInteractiveStage({
      container,
      camera: {
        defaultYaw: 0.45,
        defaultPitch: 0.24,
        defaultDist: 6.2,
        targetY: 1.18,
        minDist: 3.1,
        maxDist: 11.5,
        fovDeg: 35,
      },
      initialMode: mode,
      autoRotate,
      showControls: opts.showControls,
      background: opts.background,
      badgeText: resolved.badge,
      onModeChange: opts.onModeChange,
      getDrawCalls: (timeSec) => buildItemDrawCalls(resolved, timeSec),
      render2D: (canvas) => renderItem2DFallback(canvas, resolved),
    });
  };

  const loadItem = (nextItem: ItemPreviewSpec): void => {
    stopActive();
    resolved = resolveItem(nextItem);

    const cfg = getDebloxConfig();
    const target = extractNumericId(nextItem);
    const canFetchModern = cfg.mode === 'serverless' && Boolean(target.assetId || target.userId);

    if (canFetchModern) {
      const abort = new AbortController();
      activeAbort = abort;

      if (nextItem.thumbUrl) {
        renderReal2DThumbnail(container, nextItem.thumbUrl, resolved.title);
      } else {
        container.innerHTML =
          '<div style="width:100%;height:100%;display:grid;place-items:center;color:var(--rbx-text-muted);font-size:13px">Loading 3D preview...</div>';
      }

      if (mode === '2d') {
        if (!nextItem.thumbUrl) {
          void fetchModernThumb2DUrl(target, abort.signal).then((url2d) => {
            if (disposed || abort.signal.aborted) return;
            if (url2d) renderReal2DThumbnail(container, url2d, resolved.title);
            else mountFallbackStage();
          });
        }
        return;
      }

      void fetchModernThumb3D(target, abort.signal).then(async (asset) => {
        if (disposed || abort.signal.aborted) {
          if (asset) {
            for (const u of asset.objectUrls) URL.revokeObjectURL(u);
          }
          return;
        }
        if (asset) {
          const mounted = mountObjTurntableViewer(container, asset, autoRotate, opts.background);
          if (mounted) {
            objViewer = mounted;
            return;
          }
          for (const u of asset.objectUrls) URL.revokeObjectURL(u);
        }

        // No 3D thumbnail available: fall back cleanly to real 2D Roblox thumbnail.
        if (nextItem.thumbUrl) {
          renderReal2DThumbnail(container, nextItem.thumbUrl, resolved.title);
          return;
        }
        const url2d = await fetchModernThumb2DUrl(target, abort.signal);
        if (disposed || abort.signal.aborted) return;
        if (url2d) {
          renderReal2DThumbnail(container, url2d, resolved.title);
          return;
        }
        container.innerHTML =
          '<div style="width:100%;height:100%;display:grid;place-items:center;color:var(--rbx-text-muted);font-size:13px">No 3D preview available</div>';
      });
      return;
    }

    if (nextItem.thumbUrl) {
      renderReal2DThumbnail(container, nextItem.thumbUrl, resolved.title);
      return;
    }

    mountFallbackStage();
  };

  loadItem(item);

  return {
    update(nextItem: ItemPreviewSpec, nextOpts?: Partial<ItemPreview3DOptions>): void {
      if (nextOpts && typeof nextOpts.autoRotate === 'boolean') autoRotate = nextOpts.autoRotate;
      if (nextOpts && nextOpts.initialMode) mode = nextOpts.initialMode;
      loadItem(nextItem);
    },
    setMode(m: RenderMode): void {
      mode = m;
      if (stage) stage.setMode(m);
      if (opts.onModeChange) opts.onModeChange(m);
    },
    getMode: () => (stage ? stage.getMode() : mode),
    setAutoRotate(en: boolean): void {
      autoRotate = en;
      if (objViewer) objViewer.setAutoRotate(en);
      if (stage) stage.setAutoRotate(en);
    },
    resetCamera(): void {
      if (objViewer) objViewer.resetCamera();
      if (stage) stage.resetCamera();
    },
    getArchetype: () => resolved.archetype,
    isWebGLSupported: () => (objViewer ? true : stage ? stage.isWebGLSupported() : false),
    dispose(): void {
      disposed = true;
      stopActive();
    },
  };
}
