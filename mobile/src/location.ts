import * as Location from 'expo-location';
import type { GpsReading } from './api';

// Pede permissão e lê a posição atual com alta precisão
export async function getGpsReading(): Promise<GpsReading> {
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') {
    throw new Error('Sem permissão de localização. Ative-a nas definições do telemóvel para picar o ponto.');
  }
  if (!(await Location.hasServicesEnabledAsync())) {
    throw new Error('O GPS está desligado. Ligue a localização e tente de novo.');
  }
  try {
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    return {
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracy: pos.coords.accuracy,
      mocked: pos.mocked,
    };
  } catch {
    throw new Error('Não foi possível obter a localização. Tente novamente.');
  }
}
