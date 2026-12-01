/**
 * Design lint (docs/DESIGN.md, checklist rules 1, 4, 5 and colours): scans the screens and components
 * and lists every offending `file:line`. Tests are not scanned.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(__dirname, '..', '..');
const SCANNED = ['src/app', 'src/components'];

function sourceFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

type Source = {
  file: string;
  sf: ts.SourceFile;
  /** `const NAME = <constant number>` (literal arithmetic included): sizes hidden behind a name still count. */
  numericConsts: Map<string, number>;
  /** `const NAME = <initializer>`: local objects are looked into, and LampArt picks are recognised. */
  consts: Map<string, ts.Expression>;
  /** Names imported from '@/constants/theme'. */
  themeImports: Set<string>;
};

const unwrap = (node: ts.Expression): ts.Expression => {
  let value = node;
  while (ts.isAsExpression(value) || ts.isSatisfiesExpression(value) || ts.isParenthesizedExpression(value)) value = value.expression;
  return value;
};

/** The number `node` always evaluates to (literals and literal arithmetic), or null. */
function constantNumber(node: ts.Expression, numericConsts: Map<string, number>): number | null {
  const value = unwrap(node);
  if (ts.isNumericLiteral(value)) return Number(value.text);
  if (ts.isIdentifier(value)) return numericConsts.get(value.text) ?? null;
  if (ts.isPrefixUnaryExpression(value) && value.operator === ts.SyntaxKind.MinusToken) {
    const operand = constantNumber(value.operand, numericConsts);
    return operand === null ? null : -operand;
  }
  if (ts.isBinaryExpression(value)) {
    const a = constantNumber(value.left, numericConsts);
    const b = constantNumber(value.right, numericConsts);
    if (a === null || b === null) return null;
    switch (value.operatorToken.kind) {
      case ts.SyntaxKind.PlusToken:
        return a + b;
      case ts.SyntaxKind.MinusToken:
        return a - b;
      case ts.SyntaxKind.AsteriskToken:
        return a * b;
      case ts.SyntaxKind.SlashToken:
        return a / b;
      default:
        return null;
    }
  }
  return null;
}

function makeSource(file: string, text: string): Source {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const numericConsts = new Map<string, number>();
  const consts = new Map<string, ts.Expression>();
  const themeImports = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      consts.set(node.name.text, node.initializer);
      const value = constantNumber(node.initializer, numericConsts);
      if (value !== null) numericConsts.set(node.name.text, value);
    }
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.moduleSpecifier.text === '@/constants/theme' &&
      node.importClause?.namedBindings &&
      ts.isNamedImports(node.importClause.namedBindings)
    ) {
      for (const element of node.importClause.namedBindings.elements) themeImports.add(element.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { file, sf, numericConsts, consts, themeImports };
}

const sources: Source[] = SCANNED.flatMap((dir) => sourceFiles(path.join(ROOT, dir))).map((full) =>
  makeSource(path.relative(ROOT, full), fs.readFileSync(full, 'utf8')),
);

/** Every node for which `check` is true, as "file:line". */
function offenders(check: (node: ts.Node, src: Source) => boolean, scanned: Source[] = sources): string[] {
  const out: string[] = [];
  for (const src of scanned) {
    const visit = (node: ts.Node) => {
      if (check(node, src)) {
        const { line } = src.sf.getLineAndCharacterOfPosition(node.getStart(src.sf));
        out.push(`${src.file}:${line + 1}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(src.sf);
  }
  return out;
}

const nameOf = (node: ts.PropertyAssignment | ts.ShorthandPropertyAssignment | ts.JsxAttribute) =>
  ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) ? node.name.text : node.name.getText();

/** Spacing and radius tokens: `Spacing.md`, `Radius.pill`. */
const TOKENS = new Set(['Spacing', 'Radius']);
/**
 * Exemption: LampArt (theme.ts) is the lamp drawing's own geometry (its 1-2 pt gaps between the
 * stacked segments), not layout spacing: DESIGN.md checklist 7 treats the lamp segments as art.
 */
const DRAWING = new Set(['LampArt']);

/** The leftmost name of `a.b[c].d`, or null. */
function rootName(node: ts.Expression): string | null {
  const value = unwrap(node);
  if (ts.isIdentifier(value)) return value.text;
  if (ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value)) return rootName(value.expression);
  return null;
}

/** The theme import a name stands for, directly or through local consts (`const s = LampArt[size]`). */
function themeRoot(name: string, src: Source, seen = new Set<string>()): string | null {
  if (src.themeImports.has(name)) return name;
  const init = src.consts.get(name);
  if (!init || seen.has(name)) return null;
  seen.add(name);
  const root = rootName(init);
  return root ? themeRoot(root, src, seen) : null;
}

/** A hard-coded (non-zero, non-token) size in `node` (functions inside it are not searched). */
function hasHardCodedSize(node: ts.Node, src: Source): boolean {
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return false;
  if (ts.isNumericLiteral(node)) return Number(node.text) !== 0;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text !== '0';
  if (ts.isIdentifier(node)) {
    const value = src.numericConsts.get(node.text);
    return value !== undefined && value !== 0;
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const root = rootName(node);
    const theme = root ? themeRoot(root, src) : null;
    // Only Spacing and Radius are size tokens (and LampArt is exempt); other theme values are not.
    if (theme) return !TOKENS.has(theme) && !DRAWING.has(theme);
    // `LOCAL.pad` with `const LOCAL = { pad: 14 }`: look into the object.
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const init = src.consts.get(node.expression.text);
      const object = init ? unwrap(init) : null;
      if (object && ts.isObjectLiteralExpression(object)) {
        const prop = object.properties.find(
          (p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && nameOf(p) === node.name.text,
        );
        return prop ? hasHardCodedSize(prop.initializer, src) : false;
      }
    }
    return false; // a value computed at run time (props, insets, layout)
  }
  return ts.forEachChild(node, (child) => (hasHardCodedSize(child, src) ? true : undefined)) ?? false;
}

/**
 * Style properties (`{ gap: 4 }`, `{ gap }`) and JSX attributes (`gap={4}`) named by `pattern` whose
 * value is a hard-coded size.
 */
function literalProperty(pattern: RegExp) {
  return (node: ts.Node, src: Source) => {
    if (ts.isPropertyAssignment(node)) return pattern.test(nameOf(node)) && hasHardCodedSize(node.initializer, src);
    if (ts.isShorthandPropertyAssignment(node)) return pattern.test(nameOf(node)) && hasHardCodedSize(node.name, src);
    if (ts.isJsxAttribute(node) && node.initializer && pattern.test(nameOf(node))) {
      const value = ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
      return !!value && hasHardCodedSize(value, src);
    }
    return false;
  };
}

const isFalse = (node: ts.Node | undefined) =>
  !!node && (node.kind === ts.SyntaxKind.FalseKeyword || (ts.isJsxExpression(node) && node.expression?.kind === ts.SyntaxKind.FalseKeyword));

/** `name={false}` in JSX or `name: false` in an object. */
const setToFalse = (name: string) => (node: ts.Node) =>
  (ts.isJsxAttribute(node) && nameOf(node) === name && isFalse(node.initializer)) ||
  (ts.isPropertyAssignment(node) && nameOf(node) === name && isFalse(node.initializer));

const COLOR = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z])|\b(?:rgba?|hsla?)\(/;
const SPACING = /^(?:margin|padding)(?:Top|Bottom|Left|Right|Horizontal|Vertical|Start|End|Block|BlockStart|BlockEnd|Inline|InlineStart|InlineEnd)?$|^(?:gap|rowGap|columnGap)$/;
const RADIUS = /^border(?:TopLeft|TopRight|BottomLeft|BottomRight|TopStart|TopEnd|BottomStart|BottomEnd|StartStart|StartEnd|EndStart|EndEnd)?Radius$/;

describe('design lint (docs/DESIGN.md)', () => {
  it('scans the screens and the components', () => {
    expect(sources.some((s) => s.file.startsWith('src/components/'))).toBe(true);
    expect(sources.some((s) => s.file.includes('.test.'))).toBe(false);
  });

  it('no PanResponder', () => {
    expect(offenders((node) => ts.isIdentifier(node) && node.text === 'PanResponder')).toEqual([]);
  });

  it('no bounces={false}', () => {
    expect(offenders(setToFalse('bounces'))).toEqual([]);
  });

  it('no useNativeDriver: false', () => {
    expect(offenders(setToFalse('useNativeDriver'))).toEqual([]);
  });

  it('no hex colour literals outside src/constants/theme.ts', () => {
    const hardCoded = (node: ts.Node) =>
      (ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node) ||
        ts.isJsxText(node)) &&
      COLOR.test(node.text);
    expect(offenders(hardCoded)).toEqual([]);
  });

  it('margin*/padding*/gap/rowGap/columnGap literals are 0 or come from Spacing', () => {
    expect(offenders(literalProperty(SPACING))).toEqual([]);
  });

  it('every style object with borderRadius also sets borderCurve: "continuous"', () => {
    const missingCurve = (node: ts.Node, src: Source) => {
      if (!ts.isObjectLiteralExpression(node)) return false;
      const props = node.properties.filter(
        (p): p is ts.PropertyAssignment | ts.ShorthandPropertyAssignment =>
          ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p),
      );
      const rounded = props.some((p) => {
        if (!RADIUS.test(nameOf(p))) return false;
        const value = ts.isPropertyAssignment(p) ? p.initializer : p.name;
        return !(ts.isNumericLiteral(value) && Number(value.text) === 0) && src.numericConsts.get(value.getText()) !== 0;
      });
      const continuous = props.some((p) => {
        if (nameOf(p) !== 'borderCurve' || !ts.isPropertyAssignment(p)) return false;
        // `'continuous' as const` (or in parentheses) is still the literal.
        const value = unwrap(p.initializer);
        return ts.isStringLiteral(value) && value.text === 'continuous';
      });
      return rounded && !continuous;
    };
    expect(offenders(missingCurve)).toEqual([]);
  });

  it('border radii are 0 or come from Radius', () => {
    expect(offenders(literalProperty(RADIUS))).toEqual([]);
  });
});

describe('design lint: sizes hidden from the spacing and radius rules', () => {
  const lint = (rule: RegExp, code: string) =>
    offenders(literalProperty(rule), [makeSource('src/components/Fixture.tsx', code)]).map((at) => Number(at.split(':')[1]));

  it.each([
    ['a local object', 'const S = { inner: 14 };\nconst st = { padding: S.inner };'],
    ['a JSX attribute', 'const a = <View />;\nconst b = <Stack gap={10} />;'],
    ['literal arithmetic behind a name', 'const PAD = 7 * 2;\nconst st = { paddingHorizontal: PAD };'],
    ['a string size', "const x = 0;\nconst st = { margin: '5%' };"],
    ['a theme value that is not a Spacing token', "import { Type } from '@/constants/theme';\nconst st = { marginTop: Type.body.lineHeight };"],
  ])('flags spacing from %s', (_, code) => {
    expect(lint(SPACING, code)).toEqual([2]);
  });

  it.each([
    ['a local object', 'const R = { card: 8 };\nconst st = { borderRadius: R.card };'],
    ['a JSX attribute', 'const a = 1;\nconst b = <Image borderRadius={8} />;'],
  ])('flags radii from %s', (_, code) => {
    expect(lint(RADIUS, code)).toEqual([2]);
  });

  it('accepts tokens, zero, run-time values and the lamp drawing geometry (LampArt)', () => {
    const code = `import { LampArt, Radius, Spacing } from '@/constants/theme';
const GAP = Spacing.xs;
const LOCAL = { pad: Spacing.lg };
const s = LampArt[size];
const a = { padding: Spacing.md, margin: 0, marginTop: '0', gap: GAP, paddingLeft: LOCAL.pad, paddingBottom: insets.bottom };
const b = { gap: s.gap, rowGap: LampArt.md.gap, borderRadius: Radius.pill };
const c = <Stack gap={Spacing.sm} borderRadius={Radius.md} />;`;
    expect(lint(SPACING, code)).toEqual([]);
    expect(lint(RADIUS, code)).toEqual([]);
  });
});
