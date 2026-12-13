import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import PetWindow from './components/PetWindow';
import ChatWindow from './components/ChatWindow';

const view = new URLSearchParams(window.location.search).get('view');
const isChatView = view === 'chat';

document.documentElement.classList.add('pet-transparent-mode');
document.body.classList.add('pet-transparent-mode');

createRoot(document.getElementById('root')!).render(
  <StrictMode>{isChatView ? <ChatWindow /> : <PetWindow />}</StrictMode>
);
