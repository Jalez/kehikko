# Space agents review

The host stores module IDs and the deferred prompt in frame.sqlite under project ID and full space path. Root uses the empty path. A layout supplies the available modules. Switching layouts does not write a role. Copying a layout excludes agent choices. A single visible agent is implicit only where there is no explicit choice or migration conflict. If layouts have different sole agents, choose a primary before routing starts or shared news.

## Migration and rollback

On first host start, the transaction creating space_agents copies the old settings for each known space from its remembered or inherited layout. A missing direct layout or an ambiguous mapping creates a conflict. Use the gear beside Root or any space in the picker to review its agents in Space settings without visiting it. Confirm the primary, then optionally choose a distinct secondary and tertiary. Clearing secondary clears tertiary. Bulk approval skips unresolved conflicts and spaces without an identifiable layout. Original kehikko_settings rows remain intact. Downgrading reads those old rows and will not reflect edits made in the new version. Back up the host database before rollout. There is no live migration in this review.

## Availability and privacy

Starts wait for an explicitly selected provider that is hidden or incapable. On usage limits, new work goes to the first eligible fallback in order, secondary then tertiary. Place news remains restricted to the saved primary even when hidden. Direct session messages, conversation storage, tasks and watches retain their existing owners. No session data is copied into the settings table.

## Review limits

The snapshot can only enumerate paths visible in the local tree or layout memory at migration time. For an unavailable project or unreadable tree, the host keeps the original layout bindings and retries on startup. Unknown spaces wait for recovery or an explicit choice. Recovery preserves edits made while waiting. Archived rows from removed or displaced paths are retained under internal keys. Browser verification should include changing the primary on one layout and returning to a previously cached layout, checking all three crowns, and revisiting two spaces on the same layout.
