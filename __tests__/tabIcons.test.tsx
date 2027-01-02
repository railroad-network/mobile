/**
 * @format
 *
 * On Android a tab's spoken name joins every label inside it, and the bar draws
 * each icon twice: with a label on the icon it was "Home, Home, Home".
 */
import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';

import {
  CommunityTabIcon,
  HistoryTabIcon,
  HomeTabIcon,
  SendTabIcon,
  SettingsTabIcon,
} from '../src/components/icons/TabIcons';

test.each([HomeTabIcon, SendTabIcon, CommunityTabIcon, HistoryTabIcon, SettingsTabIcon])(
  '%p says nothing of its own',
  async Icon => {
    let r!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      r = ReactTestRenderer.create(<Icon focused color="#000000" size={24} />);
    });
    expect(r.root.findAll(n => n.props.accessibilityLabel !== undefined)).toEqual([]);
  },
);
