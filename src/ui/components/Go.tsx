import React from 'react';
import {pagePath, type RouteParams} from '../../pageRoute.js';
import {useApp} from '../context/AppContext.js';
import type {ScreenId} from '../types.js';

/** A real link to another CATlas page: it opens in place, and in a new tab when asked to. */
export function Go({to, params, onClick, ...props}: {to: ScreenId; params?: RouteParams} & React.AnchorHTMLAttributes<HTMLAnchorElement>) {
  const {navigateTo} = useApp();
  return <a href={pagePath(to, params)} onClick={event => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (window.location.pathname !== pagePath(to, params)) navigateTo(to, params);
  }} {...props}/>;
}
