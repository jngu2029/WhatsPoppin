import { registerRootComponent } from 'expo';
import App from './App';
import { resizePageForKeyboard } from './src/keyboard';
resizePageForKeyboard();
registerRootComponent(App);
