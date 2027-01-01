/**
 * @format
 *
 * A source-level guard: text someone wrote is drawn through the member-text
 * helper (`src/text/memberText.ts`). The places listed below still draw it as it
 * arrived, nearly all of them alone in a box of their own. The list may only
 * shrink.
 *
 * It reads the names of fields, so it cannot follow a value that was first put
 * in a variable with another name. It is a backstop, not a proof.
 */
// Reads the source tree, so it opts in to the Node types the app code lacks.
/// <reference types="node" />
import {readFileSync, readdirSync, type Dirent} from 'fs';
import {join} from 'path';
import ts from 'typescript';

const SRC = join(__dirname, '..', 'src');

const WAITING: Record<string, string[]> = {
  'screens/main/ConfirmReceived.tsx': ['v.memo'],
  'screens/main/Contract.tsx': ['contract.listing_title'],
  'screens/main/Contracts.tsx': ['row.listing_title'],
  'screens/main/CreateListing.tsx': ['form.description', 'form.title'],
  'screens/main/DisputeDetail.tsx': ['dispute.reason', 'r.statement', 'v.memo'],
  // Not alone in a box: the member's own name inside the app's instruction.
  'screens/main/FactoryReset.tsx': ['nickname'],
  'screens/main/GovProposalDetail.tsx': ['v.body', 'v.title'],
  'screens/main/Governance.tsx': [
    'charter.community_id',
    'charter.founding_principles',
    'charter.rights_floor',
    'proposal.title',
    'statute.title',
  ],
  'screens/main/HeldShards.tsx': ['nicknames[…]'],
  'screens/main/Home.tsx': ['identity.data.community'],
  'screens/main/Inquiries.tsx': ['row.listing_title'],
  'screens/main/Inquiry.tsx': ['entry.body', 'thread.listing_title'],
  'screens/main/ListingDetail.tsx': ['listing.description', 'listing.title'],
  'screens/main/Marketplace.tsx': ['card.title'],
  'screens/main/MyListings.tsx': ['row.title'],
  'screens/main/Receive.tsx': ['identity.nickname'],
  'screens/main/Send.tsx': ['memo'],
  'screens/main/Settings.tsx': ['displayName', 'identity.community'],
  'screens/main/SignCharter.tsx': [
    'reviewed.community_id',
    'reviewed.founding_principles',
    'reviewed.rights_floor',
  ],
  'screens/main/TransactionDetail.tsx': ['tx.listingTitle', 'tx.memo'],
  'screens/main/Vouch.tsx': ['statement', 'subjectLabel'],
  'screens/main/VouchDetail.tsx': ['counterpartyLabel', 'vouch.community'],
  'screens/main/VouchList.tsx': ['counterpartyLabel'],
  'screens/recovery/ChooseHolders.tsx': ['h.nickname'],
  'screens/recovery/DistributeShards.tsx': ['h.nickname', 'holder.nickname'],
};

/** Fields, and local copies of them, that hold what a person wrote. */
const WRITTEN = [
  'memo',
  'statement',
  'nickname',
  'community',
  'community_id',
  'founding_principles',
  'rights_floor',
  'initial_message',
  'description',
  'listing_title',
  'listingTitle',
  'counterpartyLabel',
  'subjectLabel',
  'displayName',
];
/** Also written by a person as a field, except on the app's own objects. */
const WRITTEN_FIELDS = ['title', 'body', 'reason'];
const APP_OWNED = /^(failureCopy\[failure\]|item|notice|p|result)\./;

const HELPERS = ['isolateMemberText', 'cleanMemberText'];
const DRAWN_PROPS = ['title', 'subtitle', 'label', 'value', 'placeholder', 'items', 'accessibilityLabel'];

/** The written-text expressions that reach `node`'s drawn value unchanged. */
function written(node: ts.Node): string[] {
  if (ts.isIdentifier(node)) {
    return WRITTEN.includes(node.text) ? [node.text] : [];
  }
  if (ts.isPropertyAccessExpression(node)) {
    const name = node.name.text;
    const text = node.getText().replace(/[?!]/g, '');
    if (WRITTEN.includes(name) || (WRITTEN_FIELDS.includes(name) && !APP_OWNED.test(text))) {
      return [text];
    }
    return written(node.expression);
  }
  if (ts.isElementAccessExpression(node)) {
    return node.expression.getText() === 'nicknames' ? ['nicknames[…]'] : [];
  }
  if (ts.isCallExpression(node)) {
    return HELPERS.includes(node.expression.getText())
      ? []
      : [node.expression, ...node.arguments].flatMap(written);
  }
  if (ts.isConditionalExpression(node)) {
    return [node.whenTrue, node.whenFalse].flatMap(written);
  }
  if (ts.isBinaryExpression(node)) {
    switch (node.operatorToken.kind) {
      case ts.SyntaxKind.AmpersandAmpersandToken:
        return written(node.right);
      case ts.SyntaxKind.PlusToken:
      case ts.SyntaxKind.BarBarToken:
      case ts.SyntaxKind.QuestionQuestionToken:
        return [node.left, node.right].flatMap(written);
      default:
        return [];
    }
  }
  if (ts.isTemplateExpression(node)) {
    return node.templateSpans.flatMap(span => written(span.expression));
  }
  if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) {
    return written(node.expression);
  }
  return [];
}

/** The expressions in `node` whose value is shown or spoken. */
function drawn(node: ts.Node): ts.Node[] {
  if (ts.isJsxExpression(node) && node.expression !== undefined) {
    const {parent} = node;
    if (ts.isJsxElement(parent) || ts.isJsxFragment(parent)) {
      return [node.expression];
    }
    const typedInto =
      ts.isJsxAttribute(parent) && parent.parent.parent.tagName.getText() === 'Field';
    return ts.isJsxAttribute(parent) && DRAWN_PROPS.includes(parent.name.getText()) && !typedInto
      ? [node.expression]
      : [];
  }
  if (ts.isTemplateExpression(node)) {
    return [node];
  }
  // Rows built as data and mapped to elements later.
  return ts.isArrayLiteralExpression(node) ? [...node.elements] : [];
}

function writtenIn(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const found = new Set<string>();
  const visit = (node: ts.Node) => {
    drawn(node).flatMap(written).forEach(text => found.add(text));
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...found].sort();
}

function sourceFiles(dir: string): string[] {
  return readdirSync(join(SRC, dir), {withFileTypes: true}).flatMap((entry: Dirent) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      return sourceFiles(path);
    }
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

test('written text is drawn through the helper, except where the list says not yet', () => {
  const found = Object.fromEntries(
    ['components', 'notifications', 'screens']
      .flatMap(sourceFiles)
      .map(file => [file, writtenIn(join(SRC, file))] as const)
      .filter(([, texts]) => texts.length > 0),
  );

  expect(found).toEqual(WAITING);
});
