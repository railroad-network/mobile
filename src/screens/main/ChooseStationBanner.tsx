import {Banner, Button} from '../../components';

export function ChooseStationBanner({onChoose}: {onChoose: () => void}) {
  return (
    <Banner
      variant="warning"
      title="Choose a station"
      action={
        <Button variant="primary" size="sm" onPress={onChoose}>
          Choose
        </Button>
      }>
      This phone is paired with more than one station. Pick the one to use.
    </Banner>
  );
}
