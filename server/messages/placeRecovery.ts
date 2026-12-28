import { PLACE_TOKEN_ARG, PLACE_TOKEN_LINE } from 'kehikot-module-protocol'

/**
 * How a conversation the person placed gets its parent role back on a connection that named a place of its own
 * (#629): the key its agent module gave it, passed once. A place its module records wins over `set_my_place` on
 * that connection from then on (`doorToken` binds it).
 */
export const BY_KEY = (tool: string): string =>
  `If the person placed this conversation and Kehikot gave it a key (“${PLACE_TOKEN_LINE} …”), call ${tool} again with ${PLACE_TOKEN_ARG} set to that key: the place its agent module records wins over set_my_place on this connection from then on.`

/** How the person places a conversation from inside it, in every agent module: one command, spelled as each program spells skills. */
export const HERE_COMMAND = '/kehikot-here (or $kehikot-here, where the program spells skills with $)'
