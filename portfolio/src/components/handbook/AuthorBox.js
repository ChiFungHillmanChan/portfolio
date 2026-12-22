import React from 'react';
import { Link } from 'react-router-dom';
// A 192px square crop of src/assets/profile_pic.jpg (that file is 3.5 MB; this one is 11 KB).
import photo from '../../assets/profile_pic_author.jpg';

const HANDBOOK_LINE = 'AI software engineer in Hong Kong and the UK. I write this handbook and keep it up to date.';

// Who wrote the post, shown at the end of every handbook post and field note.
const AuthorBox = ({ line = HANDBOOK_LINE }) => (
  <section
    aria-label="About the author"
    className="mt-12 flex items-center gap-4 rounded-2xl bg-white dark:bg-gray-700 shadow p-5 md:p-6"
  >
    <img
      src={photo}
      alt=""
      width="64"
      height="64"
      loading="lazy"
      className="h-16 w-16 shrink-0 rounded-full object-cover"
    />
    <div className="min-w-0">
      <p className="font-semibold text-gray-900 dark:text-white">Hillman Chan</p>
      <p className="text-sm text-gray-700 dark:text-gray-200">
        {line}
      </p>
      <Link to="/about" className="mt-1 inline-block text-sm font-medium text-blue-500 hover:underline underline-offset-2">
        More about me
      </Link>
    </div>
  </section>
);

export default AuthorBox;
