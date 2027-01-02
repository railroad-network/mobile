import {useRef, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, View, type ScrollViewProps} from 'react-native';

import {tapMin, useTheme} from '../theme';
import {Text} from './Text';

type Props = Omit<
  ScrollViewProps,
  'onLayout' | 'onContentSizeChange' | 'onScroll' | 'scrollEventThrottle'
>;

export function MoreBelowScrollView({style, children, ...rest}: Props) {
  const theme = useTheme();
  const scroll = useRef<ScrollView>(null);
  const size = useRef({viewport: 0, content: 0, offset: 0});
  const [more, setMore] = useState(false);
  const padding = StyleSheet.flatten(rest.contentContainerStyle)?.paddingBottom;
  const onlyPadding = typeof padding === 'number' ? padding : 0;

  function update(next: Partial<typeof size.current>) {
    Object.assign(size.current, next);
    const {viewport, content, offset} = size.current;
    setMore(viewport > 0 && content - viewport - offset > onlyPadding);
  }

  return (
    <View style={style}>
      <ScrollView
        {...rest}
        ref={scroll}
        style={styles.fill}
        scrollEventThrottle={32}
        onLayout={e => update({viewport: e.nativeEvent.layout.height})}
        onContentSizeChange={(_, height) => update({content: height})}
        // iOS reports a negative offset while pulling past the top.
        onScroll={e => update({offset: Math.max(0, e.nativeEvent.contentOffset.y)})}>
        {children}
      </ScrollView>
      {more && (
        <Pressable
          onPress={() =>
            scroll.current?.scrollTo({
              y: size.current.offset + size.current.viewport * 0.8,
            })
          }
          accessibilityRole="button"
          accessibilityLabel="Show more below"
          style={[styles.bar, {backgroundColor: theme.colors.primaryTint}]}>
          <Text variant="label" color={theme.colors.text}>
            More below ↓
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {flex: 1},
  bar: {minHeight: tapMin, alignItems: 'center', justifyContent: 'center'},
});
