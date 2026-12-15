export type Content = unknown;
export type Capture = (
  | { region: string; selector?: never; page?: never }
  | { selector: string; region?: never; page?: never }
  | { page: true; region?: never; selector?: never }
) & { viewport?: string; origin?: string; clicks?: string[] };
export interface FrameParent {
  source: string;
  frame: string;
  selector: string;
}
export type FrameKind = 'screen' | 'specimen' | 'host';
export interface FrameProps {
  name: string;
  kind?: FrameKind;
  width?: number;
  height?: number;
  fixture?: string;
  capture?: Capture;
  parent?: FrameParent;
  note?: string;
  locale?: string;
  proposed?: string;
  expressive?: string;
  group?: string;
  variant?: string;
  title?: string;
  entry?: string;
  stateOf?: string;
  variants?: readonly (Pick<FrameProps, 'name' | 'title' | 'variant' | 'note' | 'links' | 'subjects'> & {
    children: Content;
  })[];
  samples?: readonly { name: string; title?: string; fixture: string; state: string; capture?: Capture }[];
  subjects?: string;
  links?: Record<string, string | { to: string; title?: string }>;
  children?: Content;
}
export interface IconProps {
  'data-adg-id'?: string;
  name: string;
  size?: number;
  class?: string;
}
export type FrameInput = Omit<FrameProps, 'name'> &
  ({ name: string } | { name?: never; variants: NonNullable<FrameProps['variants']> });
export function Frame(props: FrameInput): JSX.Element;
export function Icon(props: IconProps): JSX.Element;
export function jsx(type: unknown, props: unknown, key?: string | number): JSX.Element;
export { jsx as jsxs };
export function jsxDEV(
  type: unknown,
  props: unknown,
  key?: string | number,
  isStatic?: boolean,
  source?: { fileName: string; lineNumber: number; columnNumber: number },
): JSX.Element;
export function Fragment(props: { children?: Content }): JSX.Element;
export namespace JSX {
  type Element = any;
  interface IntrinsicAttributes {
    key?: string | number;
  }
  interface ElementChildrenAttribute {
    children: {};
  }
  interface IntrinsicElements {
    [name: string]: { class?: string; 'data-adg-id'?: string; children?: Content; [attribute: string]: unknown };
  }
}
