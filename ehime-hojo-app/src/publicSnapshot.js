import { createContext, useContext } from 'react';

// Normal browser routes continue to load from the public views.
export const PublicSnapshot = createContext(null);
export const usePublicSnapshot = () => useContext(PublicSnapshot);
