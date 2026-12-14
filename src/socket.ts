import { io } from 'socket.io-client';

const BACKEND_URL = (typeof import.meta !== 'undefined' && import.meta.env) 
    ? (import.meta.env.VITE_BACKEND_URL || '') 
    : '';


export const socket = io(BACKEND_URL, {
    autoConnect: false
});

let _authenticated = false;
socket.on('authenticated', () => {
    _authenticated = true;
});
socket.on('disconnect', () => {
    _authenticated = false;
});


export const isSocketAuthenticated = () => {
    return _authenticated;
};

export const onceAuthenticated = (callback: () => void) => {
    if (_authenticated) {
        callback();
    } else {
        socket.once('authenticated', callback);
    }
};

export * from './auth';
