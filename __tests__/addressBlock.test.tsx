/**
 * @format
 *
 * The one way a whole address is drawn, for two people to compare.
 */
import React from 'react';
import {StyleSheet} from 'react-native';
import ReactTestRenderer, {act} from 'react-test-renderer';

import {AddressBlock} from '../src/components/AddressBlock';
import {ThemeProvider} from '../src/theme';

const ADDRESS =
  'rrn190u2l6jrruaq2qzr4h0uwv6x8xa7cvjxnl03vc4z7d3jtk8zutrqcl67ar';

function render() {
  let r!: ReactTestRenderer.ReactTestRenderer;
  act(() => {
    r = ReactTestRenderer.create(
      <ThemeProvider>
        <AddressBlock address={ADDRESS} />
      </ThemeProvider>,
    );
  });
  return r.root.find(
    n => n.props.testID === 'address-block' && typeof n.type === 'string',
  );
}

test('draws every character, in groups of four that each stay whole', () => {
  const groups = render()
    .findAll(n => (n.type as unknown as string) === 'Text')
    .map(n => n.children.join(''));
  expect(groups.join('')).toBe(ADDRESS);
  expect(groups.slice(0, 2)).toEqual(['rrn1', '90u2']);
  expect(groups.every(g => g.length <= 4)).toBe(true);
});

test('keeps the groups in order on a right-to-left phone', () => {
  expect(StyleSheet.flatten(render().props.style)).toMatchObject({
    flexDirection: 'row',
    flexWrap: 'wrap',
    direction: 'ltr',
  });
});

test('is read aloud one character at a time, group by group', () => {
  expect(render().props.accessibilityLabel).toMatch(
    /^Address: r r n 1, 9 0 u 2, /,
  );
});
