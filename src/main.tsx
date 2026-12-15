import {createRoot} from 'react-dom/client';
import App from './renderer/App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);
