import {useCallback, useState} from 'react';
import {useFocusEffect} from '@react-navigation/native';

import {loadVouchNicknames, type VouchNicknames} from './vouchNicknames';

/** The saved {@link VouchNicknames}, re-read whenever the screen regains focus. */
export function useVouchNicknames(): VouchNicknames {
  const [nicknames, setNicknames] = useState<VouchNicknames>({});
  useFocusEffect(
    useCallback(() => {
      let active = true;
      loadVouchNicknames()
        .then(m => active && setNicknames(m))
        .catch(() => active && setNicknames({}));
      return () => {
        active = false;
      };
    }, []),
  );
  return nicknames;
}
