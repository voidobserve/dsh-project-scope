'use strict'

const React = require('react')
const h = React.createElement

function svg(viewBox, width, height, children, extra) {
  return h('svg', {
    viewBox,
    width,
    height,
    'aria-hidden': true,
    style: { display: 'block', flex: 'none' },
    ...extra,
  }, ...children)
}

function grip() {
  return svg('0 0 12 12', 12, 12, [
    h('path', { key: 'a', d: 'M2 3h8', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
    h('path', { key: 'b', d: 'M2 6h8', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
    h('path', { key: 'c', d: 'M2 9h8', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
  ])
}

function plus() {
  return svg('0 0 16 16', 14, 14, [
    h('path', { key: 'a', d: 'M8 3v10M3 8h10', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' }),
  ])
}

function menu() {
  return svg('0 0 16 16', 14, 14, [
    h('path', { key: 'a', d: 'M3 5h10M3 10h10', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
  ])
}

function caret() {
  return svg('0 0 16 16', 12, 12, [
    h('path', { key: 'a', d: 'M4 6l4 4 4-4', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }),
  ])
}

function pin(filled) {
  return svg('0 0 16 16', 12, 12, [
    h('path', {
      key: 'a',
      d: 'M8 1.5l1.9 3.9 4.1.6-3 2.9.7 4.2L8 11l-3.7 2.1.7-4.2-3-2.9 4.1-.6z',
      fill: filled ? 'currentColor' : 'none',
      stroke: 'currentColor',
      strokeWidth: 1.2,
      strokeLinejoin: 'round',
    }),
  ])
}

function star(filled) {
  return svg('0 0 16 16', 13, 13, [
    h('path', {
      key: 'a',
      d: 'M8 1.5l1.9 3.9 4.1.6-3 2.9.7 4.2L8 11l-3.7 2.1.7-4.2-3-2.9 4.1-.6z',
      fill: filled ? 'currentColor' : 'none',
      stroke: 'currentColor',
      strokeWidth: 1.2,
      strokeLinejoin: 'round',
    }),
  ])
}

function more() {
  return svg('0 0 16 16', 12, 12, [
    h('circle', { key: 'a', cx: 3.5, cy: 8, r: 1.2, fill: 'currentColor' }),
    h('circle', { key: 'b', cx: 8, cy: 8, r: 1.2, fill: 'currentColor' }),
    h('circle', { key: 'c', cx: 12.5, cy: 8, r: 1.2, fill: 'currentColor' }),
  ])
}

function back() {
  return svg('0 0 16 16', 12, 12, [
    h('path', { key: 'a', d: 'M10 3L5 8l5 5', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }),
  ])
}

function edit() {
  return svg('0 0 16 16', 12, 12, [
    h('path', { key: 'a', d: 'M3 13l1-3 7-7 2 2-7 7-3 1z', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round' }),
  ])
}

function trash() {
  return svg('0 0 16 16', 12, 12, [
    h('path', {
      key: 'a',
      d: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5',
      fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round',
    }),
  ])
}

function folder() {
  return svg('0 0 16 16', 12, 12, [
    h('path', { key: 'a', d: 'M1.8 4.6h4.1l1.1 1.5h7.2v7.1H1.8z', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round' }),
  ])
}

function search() {
  return svg('0 0 16 16', 13, 13, [
    h('circle', { key: 'a', cx: 7, cy: 7, r: 4.2, fill: 'none', stroke: 'currentColor', strokeWidth: 1.4 }),
    h('path', { key: 'b', d: 'M10.2 10.2L14 14', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
  ])
}

function sort() {
  return svg('0 0 16 16', 13, 13, [
    h('path', { key: 'a', d: 'M5 3v10M2.5 5.5L5 3l2.5 2.5', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }),
    h('path', { key: 'b', d: 'M11 13V3M8.5 10.5L11 13l2.5-2.5', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }),
  ])
}

function info() {
  return svg('0 0 16 16', 13, 13, [
    h('circle', { key: 'a', cx: 8, cy: 8, r: 6, fill: 'none', stroke: 'currentColor', strokeWidth: 1.4 }),
    h('path', { key: 'b', d: 'M8 7v4M8 5v.2', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
  ])
}

function close() {
  return svg('0 0 16 16', 12, 12, [
    h('path', { key: 'a', d: 'M3 3l10 10M13 3L3 13', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
  ])
}

function unarchive() {
  return svg('0 0 16 16', 12, 12, [
    h('path', { key: 'a', d: 'M3 8a5 5 0 105-5', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
  ])
}

const icons = { grip, plus, menu, caret, pin, star, more, back, edit, trash, folder, search, sort, info, close, unarchive }

module.exports = icons
