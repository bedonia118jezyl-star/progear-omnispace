"use client";

import Image from "next/image";
import { useState } from "react";

// Only ship artwork for products in the active catalog. No database writes.
const artworkSlugs = `
camping-cookware-set
exercise-ball
yoga-mat
sports-backpack
volleyball
resistance-bands
camping-chair
tennis-racket
shoe-bag
training-shoes
sleeping-mat
dry-bag
goalkeeper-gloves
sleeping-bag
baseball-softball
shin-guards
hiking-shoes
knee-pads
kettlebell
compression-shirt
table-tennis-ball-set
table-tennis-paddle
basketball
sports-shorts
football-cleats
gym-gloves
chess-set
camping-backpack
badminton-racket
badminton-shuttlecock
hydration-pack
sports-helmet
dumbbells
running-shoes
elbow-pads
portable-water-filter
sports-duffel-bag
sports-jersey
boxing-gloves
hiking-poles
mouthguard
camping-tent
volleyball-shoes
tracksuit
sports-towel
football
sports-leggings
jump-rope
tennis-ball-set
sports-socks
water-bottle
camping-stove
camping-lantern
badminton-shoes
basketball-shoes
camping-headlamp
ski-bag
fencing-glove
wrestling-mat
neck-warmer
swimming-kickboard
thermal-socks
hockey-helmet
kick-shield
focus-mitts
balaclava
trekking-backpack-rain-cover
ice-skates
wrist-guards
chest-protector
track-and-field-spikes
sports-windbreaker
competition-timer
medicine-ball
sports-cap
fencing-mask
diving-mask
waterproof-phone-pouch
target-stand
cycling-helmet
wrist-support
skate-guards
ball-bag
swimming-fins
cycling-shoes
volleyball-net
pickleball-net
gym-training-bag
sweatband
racquet-bag
bow-string
skis
taekwondo-dobok
hand-wraps
camping-hammock
kayak
recurve-bow
compass
training-belt
archery-arrows
multi-tool
boxing-speed-bag
hurdles
cycling-shorts
snow-gloves
training-cones
wrestling-singlet
thermal-base-layer
chess-clock
chess-pieces
indoor-football
pool-table-accessories
dartboard
hockey-puck
dart-shafts
swimming-pull-buoy
grappling-dummy
exercise-mat
snorkel
training-pads
hand-protectors
ear-plugs
pull-up-bar
binoculars
finger-tab
camping-shower
karate-gi
snowboard-bindings
portable-camping-table
ski-poles
agility-ladder
table-tennis-net
barbell-and-weight-plates
swimming-hand-paddles
foam-roller
weight-bench
pool-cue
water-sports-helmet
boxing-headgear
sports-ankle-support
hockey-gloves
nose-clip
cricket-ball
scoreboard
pickleball-balls
figure-skates
ski-boots
water-shoes
padel-ball
rugby-ball
badminton-net
swimming-goggles
swimming-cap
arm-guard
snowboard
ski-bindings
paddle
compound-bow
swim-shorts
rash-guard
equipment-backpack
measuring-equipment
snowboard-bag
pickleball-shoes
ski-jacket
training-shirt
cycling-jersey
swimming-suit
sports-water-jug
hiking-gaiters
tennis-shoes
equipment-case
boxing-mitts
futsal-shoes
protective-carrying-case
target
punching-bag
waterproof-backpack
sports-armband
martial-arts-uniform
futsal-ball
football-goal-portable-goal
snow-pants
sports-training-shirt
thermal-beanie
fencing-jacket
life-jacket
groin-guard
ski-helmet
cricket-bat
handball
soft-tip-darts
cue-ball
billiard-balls
steel-tip-darts
chess-board
baseball-bat
hockey-goal
table-tennis-table
dart-flights
pickleball-paddle
wrestling-shoes
snowboard-boots
`.trim().split(/\s+/);
const artwork = new Set(artworkSlugs);
// Staging product IDs 4–206 were verified against these immutable slugs in ID order.
// The ID fallback covers partial wishlist/order/cart payloads after display-name edits.
const artworkById = new Map(artworkSlugs.map((slug, index) => [index + 4, slug] as const));

type Item = { id?: number | null; name?: string | null; slug?: string | null; image_url?: string | null };

export default function ProductArtwork({ product, className }: { product?: Item | null; className?: string }) {
  const name = product?.name?.trim() || "Product";
  const suppliedSlug = product?.slug?.trim();
  const nameSlug = name.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-");
  const slug = suppliedSlug && artwork.has(suppliedSlug)
    ? suppliedSlug
    : (typeof product?.id === "number" ? artworkById.get(product.id) : undefined)
      ?? (!suppliedSlug && artwork.has(nameSlug) ? nameSlug : undefined);
  const local = slug ? `/images/${slug}.webp` : null;
  const photo = product?.image_url?.trim();
  const [failed, setFailed] = useState<string[]>([]);
  const src = [photo, local].find((url) => url && !failed.includes(url));
  if (!src) return <span className={className} role="img" aria-label={name}>{name}</span>;
  return (
    <Image
      key={src}
      src={src}
      alt={src === local ? name + " illustration" : name}
      width={360}
      height={360}
      unoptimized
      className={className}
      style={{ objectFit: "contain", background: "white" }}
      onError={() => setFailed((urls) => [...urls, src])}
    />
  );
}
