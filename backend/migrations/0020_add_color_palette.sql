-- Migration 0020: Add user color_palette preference to profiles
PRAGMA foreign_keys = ON;

ALTER TABLE profiles
ADD COLUMN color_palette TEXT NOT NULL DEFAULT 'ember'
CHECK (color_palette IN ('ember', 'ocean', 'sage', 'plum'));
