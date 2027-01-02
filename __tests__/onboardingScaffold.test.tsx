import React from 'react';
import {ScrollView, StyleSheet, Text} from 'react-native';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {MoreBelowScrollView} from '../src/components';
import {ThemeProvider} from '../src/theme';
import {OnboardingScaffold} from '../src/screens/onboarding/OnboardingScaffold';

const metrics = {
  frame: {x: 0, y: 0, width: 360, height: 640},
  insets: {top: 24, left: 0, right: 0, bottom: 48},
};

async function screen() {
  let r!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <OnboardingScaffold>
            <Text>answers</Text>
          </OnboardingScaffold>
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  const scroll = r.root.findByType(ScrollView);
  const size = (viewport: number, content: number) =>
    act(async () => {
      scroll.props.onLayout({nativeEvent: {layout: {height: viewport}}});
      scroll.props.onContentSizeChange(360, content);
    });
  const scrollTo = (offset: number) =>
    act(async () => {
      scroll.props.onScroll({nativeEvent: {contentOffset: {y: offset}}});
    });
  const saysMore = () =>
    r.root.findAll(n => n.props.accessibilityLabel === 'Show more below').length > 0;
  return {size, scrollTo, saysMore};
}

test('a screen that fits does not claim there is more', async () => {
  const {size, saysMore} = await screen();
  await size(500, 500);
  expect(saysMore()).toBe(false);
});

test('a screen that goes on below the edge says so until the end is reached', async () => {
  const {size, scrollTo, saysMore} = await screen();
  await size(500, 900);
  expect(saysMore()).toBe(true);
  await scrollTo(200);
  expect(saysMore()).toBe(true);
  await scrollTo(400);
  expect(saysMore()).toBe(false);
});

test('pulling down on a screen that fits does not claim there is more', async () => {
  const {size, scrollTo, saysMore} = await screen();
  await size(500, 510);
  await scrollTo(-60);
  expect(saysMore()).toBe(false);
});

test.each([
  ['without a footer', undefined, 48],
  ['with a footer, which keeps clear itself', <Text key="f">Continue</Text>, 0],
])('the scrolling part %s keeps clear of the system buttons', async (_, footer, clear) => {
  let r!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    r = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ThemeProvider>
          <OnboardingScaffold footer={footer}>
            <Text>answers</Text>
          </OnboardingScaffold>
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  const region = r.root.findByType(MoreBelowScrollView);
  expect(StyleSheet.flatten(region.props.style).paddingBottom ?? 0).toBe(clear);
});
