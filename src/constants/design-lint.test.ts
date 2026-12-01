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

type Source = { file: string; sf: ts.SourceFile; numericConsts: Map<string, number> };

/** `const NAME = <number>` declarations of a file (literal sizes hidden behind a name still count). */
function numericConstants(sf: ts.SourceFile): Map<string, number> {
  const out = new Map<string, number>();
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const value = literalValue(node.initializer);
      if (value !== null) out.set(node.name.text, value);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function literalValue(node: ts.Expression): number | null {
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) {
    return -Number(node.operand.text);
  }
  return null;
}

const sources: Source[] = SCANNED.flatMap((dir) => sourceFiles(path.join(ROOT, dir))).map((full) => {
  const sf = ts.createSourceFile(full, fs.readFileSync(full, 'utf8'), ts.ScriptTarget.Latest, true);
  return { file: path.relative(ROOT, full), sf, numericConsts: numericConstants(sf) };
});

/** Every node for which `check` is true, as "file:line". */
function offenders(check: (node: ts.Node, src: Source) => boolean): string[] {
  const out: string[] = [];
  for (const src of sources) {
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

/** A non-zero number written in `node` itself (functions inside it are not searched). */
function hasNonZeroLiteral(node: ts.Node, src: Source): boolean {
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return false;
  if (ts.isNumericLiteral(node)) return Number(node.text) !== 0;
  if (ts.isIdentifier(node)) {
    const value = src.numericConsts.get(node.text);
    return value !== undefined && value !== 0;
  }
  // `Spacing.md`, `s.gap`: a token or a computed value, not a literal.
  if (ts.isPropertyAccessExpression(node)) return false;
  return ts.forEachChild(node, (child) => (hasNonZeroLiteral(child, src) ? true : undefined)) ?? false;
}

/** Property assignments (`{ gap: 4 }`, `{ gap }`) named by `pattern` whose value has a non-zero literal. */
function literalProperty(pattern: RegExp) {
  return (node: ts.Node, src: Source) => {
    if (ts.isPropertyAssignment(node)) return pattern.test(nameOf(node)) && hasNonZeroLiteral(node.initializer, src);
    if (ts.isShorthandPropertyAssignment(node)) return pattern.test(nameOf(node)) && hasNonZeroLiteral(node.name, src);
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
        let value: ts.Expression = p.initializer;
        // `'continuous' as const` (or in parentheses) is still the literal.
        while (ts.isAsExpression(value) || ts.isSatisfiesExpression(value) || ts.isParenthesizedExpression(value)) value = value.expression;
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
